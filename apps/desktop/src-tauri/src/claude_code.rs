//! Runs the user's own Claude Code (`claude -p`) as a chat provider, signed in with their Claude
//! plan. The app never reads or stores that login: it starts the installed program and relays
//! what it prints. Claude Code is started with every tool, hook, skill and MCP server turned off
//! and in an empty folder of its own, so it can only answer; it can't touch files or run commands.
//! The conversation goes over standard input, not the command line.

use crate::mcp_bridge::{Bridge, ToolBackend, SERVER_NAME};
use crate::provider_http::HttpEvent;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

/// Most that is sent in one request, so a runaway chat can't be piped into the program.
const MAX_PROMPT: usize = 2_000_000;
const MAX_SYSTEM: usize = 200_000;
/// How long the program may take to answer `--version`, or a login shell to name it.
const PROBE_TIMEOUT: Duration = Duration::from_secs(6);

/// Where the program was last found, so a reply doesn't start a login shell to look again.
static FOUND: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeCodeStatus {
    /// Full path of the `claude` program, if it was found.
    pub path: Option<String>,
    pub version: Option<String>,
}

/// A model alias or id Claude Code accepts, or empty for its own default.
pub fn valid_model(model: &str) -> bool {
    model.len() <= 80
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '[' | ']'))
}

fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// Folders Claude Code is usually installed into, for when the app was started from the Dock and
/// so doesn't see the shell's PATH.
fn candidate_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![
        home.join(".local/bin"),
        home.join(".claude/local"),
        home.join(".npm-global/bin"),
        home.join(".bun/bin"),
        home.join(".volta/bin"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ];
    // nvm keeps one bin folder per Node version; newest first.
    if let Ok(entries) = std::fs::read_dir(home.join(".nvm/versions/node")) {
        let mut versions: Vec<PathBuf> = entries.flatten().map(|e| e.path().join("bin")).collect();
        versions.sort();
        versions.reverse();
        dirs.extend(versions);
    }
    dirs
}

/// The last absolute path a login shell printed (shell start-up files may print other text).
fn path_from_shell_output(output: &str) -> Option<PathBuf> {
    output
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with('/') && !l.contains(' '))
        .map(PathBuf::from)
}

/// Asks the user's login shell where `claude` is (it knows about nvm, Volta and the like).
fn find_with_login_shell() -> Option<PathBuf> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut command = std::process::Command::new(shell);
    crate::child_env::apply(&mut command);
    let mut child = command
        .args(["-ilc", "command -v claude"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = std::time::Instant::now() + PROBE_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(50));
            }
            _ => {
                let _ = child.kill();
                return None;
            }
        }
    }
    let mut out = String::new();
    use std::io::Read;
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    path_from_shell_output(&out).filter(|p| is_executable(p))
}

/// Finds the installed `claude` program. Blocking: call it from `spawn_blocking`.
pub fn find_claude() -> Option<PathBuf> {
    if let Ok(known) = FOUND.lock() {
        if let Some(p) = known.as_ref().filter(|p| is_executable(p)) {
            return Some(p.clone());
        }
    }
    let from_path = std::env::var_os("PATH").into_iter().flat_map(|p| {
        std::env::split_paths(&p)
            .map(|d| d.join("claude"))
            .collect::<Vec<_>>()
    });
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let usual = home
        .iter()
        .flat_map(|h| candidate_dirs(h))
        .map(|d| d.join("claude"));
    let found = from_path
        .chain(usual)
        .find(|p| is_executable(p))
        .or_else(find_with_login_shell);
    if let (Some(p), Ok(mut known)) = (&found, FOUND.lock()) {
        *known = Some(p.clone());
    }
    found
}

/// Whether Claude Code is installed, and its version.
pub async fn status() -> ClaudeCodeStatus {
    let Ok(Some(path)) = tokio::task::spawn_blocking(find_claude).await else {
        return ClaudeCodeStatus {
            path: None,
            version: None,
        };
    };
    let version = tokio::time::timeout(PROBE_TIMEOUT, command(&path).arg("--version").output())
        .await
        .ok()
        .and_then(Result::ok)
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|v| !v.is_empty());
    ClaudeCodeStatus {
        path: Some(path.to_string_lossy().into_owned()),
        version,
    }
}

/// Whether the program is signed in (`claude auth status`), or `None` when that can't be told.
async fn signed_in(claude: &Path) -> Option<bool> {
    let out = tokio::time::timeout(
        PROBE_TIMEOUT,
        command(claude).args(["auth", "status", "--json"]).output(),
    )
    .await
    .ok()?
    .ok()?;
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    json.get("loggedIn").and_then(|v| v.as_bool())
}

/// How long to wait for the person to finish signing in in their browser.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

/// Sign in with `claude auth login`: it opens the browser, waits for the approval and exits.
/// The arguments are fixed, so the page can't pass anything to the program. Returns whether
/// Claude Code is signed in afterwards.
pub async fn sign_in() -> Result<bool, String> {
    let claude = tokio::task::spawn_blocking(find_claude)
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Claude Code isn't installed or couldn't be found.")?;
    sign_in_with(&claude, SIGN_IN_TIMEOUT).await
}

async fn sign_in_with(claude: &Path, wait: Duration) -> Result<bool, String> {
    let mut child = command(claude)
        .args(["auth", "login", "--claudeai"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Couldn't start Claude Code: {e}"))?;
    match tokio::time::timeout(wait, child.wait()).await {
        Ok(Ok(_)) => {}
        Ok(Err(e)) => return Err(format!("Sign in stopped: {e}")),
        Err(_) => {
            let _ = child.kill().await;
            return Err("Sign in took too long. Try again.".into());
        }
    }
    Ok(signed_in(claude).await.unwrap_or(false))
}

/// A command for the program with the environment it needs: its own folder first on PATH (it is
/// a Node script, and Node usually sits beside it), and no API key variables, so it signs in with
/// the user's Claude plan instead of billing an API key.
fn command(claude: &Path) -> Command {
    let mut cmd = Command::new(claude);
    let mut path = std::ffi::OsString::new();
    if let Some(dir) = claude.parent() {
        path.push(dir);
        path.push(":");
    }
    path.push(crate::child_env::var("PATH").unwrap_or_default());
    // Without the AppImage's library paths, which would make Node and the program fail.
    crate::child_env::apply_tokio(&mut cmd);
    cmd.env("PATH", path)
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("ANTHROPIC_AUTH_TOKEN")
        // Claude Code holds MCP tools back and loads them through its own ToolSearch tool. This
        // app turns every built-in tool off (`--tools ""`), ToolSearch included, so held-back
        // tools would never be offered and Claude Code would answer that it has none.
        //
        // Allowing only ToolSearch instead was tried against a stub server with 45 tools: the
        // model searched, didn't find the tool and gave up, while with tool search off it called
        // the tool first time. The price is that every enabled tool's description and schema is
        // in each prompt, so many large connectors make replies slower and costlier. Tools can be
        // turned off one by one in Settings › Integrations to shrink that.
        .env("ENABLE_TOOL_SEARCH", "false")
        .kill_on_drop(true);
    cmd
}

/// What one reply asks of the program.
pub struct Request {
    pub system: String,
    pub prompt: String,
    pub model: String,
    /// Where tool calls go. Without it, Claude Code has no tools at all.
    pub tools: Option<Arc<dyn ToolBackend>>,
}

/// The arguments that make Claude Code a plain assistant: no built-in tools, hooks or other MCP
/// servers. With `mcp_config`, the one server in it (Interfacer's own tools) is allowed.
fn arguments(request: &Request, mcp_config: Option<&Path>, system_file: &Path) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        // No built-in tools, MCP servers, skills, hooks or saved sessions.
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--disable-slash-commands",
        "--no-session-persistence",
        // From a file only this user can read, not the command line, where any process could see
        // it (it can hold the user's memory note and instructions).
        "--system-prompt-file",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args.push(system_file.to_string_lossy().into_owned());
    if let Some(config) = mcp_config {
        // Interfacer's tools, and only those. Each call still goes through Interfacer's own
        // permission gate; Claude Code's own prompts never come up in `-p` mode.
        args.push("--mcp-config".into());
        args.push(config.to_string_lossy().into_owned());
        args.push("--allowedTools".into());
        args.push(format!("mcp__{SERVER_NAME}"));
    }
    if !request.model.is_empty() {
        args.push("--model".into());
        args.push(request.model.clone());
    }
    args
}

/// Runs one reply, sending each line the program prints as a chunk. `cancel` kills the program.
pub async fn run(
    work_dir: &Path,
    claude: &Path,
    mut request: Request,
    cancel: Arc<tokio::sync::Notify>,
    send: impl Fn(HttpEvent),
) {
    // Tools: a small MCP server for this reply only, which Claude Code connects to.
    let tools = request.tools.take();
    let mut bridge = None;
    let mut config_file = None;
    if let Some(backend) = tools {
        let started = Bridge::start(backend).await;
        let made = started.and_then(|b| {
            std::fs::create_dir_all(work_dir)?;
            let path = work_dir.join(format!("mcp-{}.json", &b.token()[..12]));
            write_private(&path, b.mcp_config().as_bytes())?;
            Ok((b, path))
        });
        match made {
            Ok((b, path)) => {
                bridge = Some(b);
                config_file = Some(path);
            }
            Err(e) => {
                return send(HttpEvent::Error {
                    message: format!("Couldn't start the tool connection for Claude Code: {e}"),
                })
            }
        }
    }
    run_program(
        work_dir,
        claude,
        request,
        config_file.as_deref(),
        cancel,
        send,
    )
    .await;
    // The reply is over: stop the server, cancel calls still waiting, and delete the config.
    if let Some(b) = bridge {
        b.shutdown();
    }
    if let Some(path) = config_file {
        let _ = std::fs::remove_file(path);
    }
}

/// A file that is deleted when this goes away, whichever way the run ends.
struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A name no other run is using.
fn unique_name(prefix: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!(
        "{prefix}-{nanos:x}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

/// Writes a file only its owner can read (the config holds this reply's token).
fn write_private(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(contents)
}

async fn run_program(
    work_dir: &Path,
    claude: &Path,
    request: Request,
    mcp_config: Option<&Path>,
    cancel: Arc<tokio::sync::Notify>,
    send: impl Fn(HttpEvent),
) {
    if !valid_model(&request.model) {
        return send(HttpEvent::Error {
            message: "That isn't a model name Claude Code accepts.".into(),
        });
    }
    if request.prompt.len() > MAX_PROMPT || request.system.len() > MAX_SYSTEM {
        return send(HttpEvent::Error {
            message: "This conversation is too long to send to Claude Code.".into(),
        });
    }
    if let Err(e) = std::fs::create_dir_all(work_dir) {
        return send(HttpEvent::Error {
            message: format!("Couldn't make Claude Code's working folder: {e}"),
        });
    }
    let system_path = work_dir.join(format!("{}.txt", unique_name("system")));
    if let Err(e) = write_private(&system_path, request.system.as_bytes()) {
        return send(HttpEvent::Error {
            message: format!("Couldn't prepare Claude Code's instructions: {e}"),
        });
    }
    let _system_file = TempFile(system_path.clone());
    let mut child = match command(claude)
        .args(arguments(&request, mcp_config, &system_path))
        .current_dir(work_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // A tool call can wait a long time for the user to approve it.
        .env("MCP_TOOL_TIMEOUT", "3600000")
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            return send(HttpEvent::Error {
                message: format!("Couldn't start Claude Code: {e}"),
            })
        }
    };
    send(HttpEvent::Head {
        status: 200,
        headers: vec![],
    });

    // The conversation goes over standard input, then it is closed so the program starts.
    if let Some(mut stdin) = child.stdin.take() {
        let prompt = request.prompt;
        tokio::spawn(async move {
            let _ = stdin.write_all(prompt.as_bytes()).await;
        });
    }
    // Its complaints, for the error message if it fails.
    let stderr = child.stderr.take();
    let complaints = tokio::spawn(async move {
        let mut text = String::new();
        if let Some(mut s) = stderr {
            let mut buf = vec![0u8; 8192];
            if let Ok(n) = s.read(&mut buf).await {
                text = String::from_utf8_lossy(&buf[..n]).into_owned();
            }
        }
        text
    });

    let Some(stdout) = child.stdout.take() else {
        return send(HttpEvent::Error {
            message: "Couldn't read Claude Code's output.".into(),
        });
    };
    let mut lines = BufReader::new(stdout).lines();
    loop {
        tokio::select! {
            _ = cancel.notified() => {
                let _ = child.kill().await;
                return send(HttpEvent::Cancelled);
            }
            next = lines.next_line() => match next {
                Ok(Some(line)) => send(HttpEvent::Chunk { data: line }),
                Ok(None) => break,
                Err(e) => {
                    let _ = child.kill().await;
                    return send(HttpEvent::Error { message: format!("Claude Code's output broke off: {e}") });
                }
            }
        }
    }
    let ok = child.wait().await.map(|s| s.success()).unwrap_or(false);
    if ok {
        send(HttpEvent::End);
    } else {
        let said = complaints.await.unwrap_or_default();
        // A failed run usually also printed a JSON error line the app already understands; this
        // is for when it printed nothing useful (not signed in, crashed).
        send(HttpEvent::Error {
            message: if said.trim().is_empty() {
                "Claude Code stopped without finishing.".into()
            } else {
                said.trim().chars().take(600).collect()
            },
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A stand-in `claude`: `auth login` runs `login`, `auth status` prints `status`.
    fn fake_claude(dir: &Path, login: &str, status: &str) -> PathBuf {
        let path = dir.join("claude");
        let script = format!(
            "#!/bin/sh\ncase \"$2\" in\n login) {login} ;;\n status) echo '{status}' ;;\nesac\n"
        );
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[tokio::test]
    async fn sign_in_reports_whether_the_program_is_signed_in_afterwards() {
        let dir = tempfile::tempdir().unwrap();
        let ok = fake_claude(dir.path(), "exit 0", r#"{"loggedIn":true}"#);
        assert_eq!(sign_in_with(&ok, Duration::from_secs(5)).await, Ok(true));
        let out = fake_claude(dir.path(), "exit 0", r#"{"loggedIn":false}"#);
        assert_eq!(sign_in_with(&out, Duration::from_secs(5)).await, Ok(false));
        let junk = fake_claude(dir.path(), "exit 1", "not json");
        assert_eq!(sign_in_with(&junk, Duration::from_secs(5)).await, Ok(false));
    }

    #[tokio::test]
    async fn sign_in_stops_waiting_after_the_time_limit() {
        let dir = tempfile::tempdir().unwrap();
        let slow = fake_claude(dir.path(), "sleep 30", r#"{"loggedIn":true}"#);
        let err = sign_in_with(&slow, Duration::from_millis(200))
            .await
            .unwrap_err();
        assert!(err.contains("too long"), "{err}");
    }

    #[test]
    fn model_names_are_checked() {
        for ok in [
            "",
            "sonnet",
            "claude-sonnet-5-5",
            "opus[1m]",
            "claude-3.5:latest",
        ] {
            assert!(valid_model(ok), "{ok}");
        }
        for bad in ["a b", "x;rm", "$(id)", "../x", &"m".repeat(81)] {
            assert!(!valid_model(bad), "{bad}");
        }
    }

    #[test]
    fn the_last_path_a_login_shell_prints_is_the_program() {
        let out = "Welcome back\nnvm loaded\n/Users/me/.nvm/versions/node/v22/bin/claude\n";
        assert_eq!(
            path_from_shell_output(out),
            Some(PathBuf::from("/Users/me/.nvm/versions/node/v22/bin/claude"))
        );
        assert_eq!(path_from_shell_output("claude not found\n"), None);
        assert_eq!(path_from_shell_output("alias claude='x y'"), None);
    }

    #[test]
    fn usual_places_include_nvm_newest_first() {
        let home = tempfile::tempdir().unwrap();
        for v in ["v20.1.0", "v22.3.0"] {
            std::fs::create_dir_all(home.path().join(format!(".nvm/versions/node/{v}/bin")))
                .unwrap();
        }
        let dirs = candidate_dirs(home.path());
        let nvm: Vec<_> = dirs
            .iter()
            .filter(|d| d.to_string_lossy().contains(".nvm"))
            .collect();
        assert!(nvm[0].to_string_lossy().contains("v22.3.0"));
        assert!(dirs.contains(&home.path().join(".local/bin")));
    }

    #[test]
    fn claude_code_gets_its_mcp_tools_offered_directly_and_no_api_key() {
        let cmd = command(Path::new("/opt/bin/claude"));
        let envs: std::collections::HashMap<_, _> = cmd
            .as_std()
            .get_envs()
            .map(|(k, v)| (k.to_os_string(), v.map(|v| v.to_os_string())))
            .collect();
        // Without this, Claude Code would hold the tools back for a ToolSearch tool that
        // `--tools ""` removed, and the model would be told it has no tools.
        assert_eq!(
            envs.get(std::ffi::OsStr::new("ENABLE_TOOL_SEARCH")),
            Some(&Some("false".into()))
        );
        // Removed, not just left unset: a key set in the user's shell must not be used.
        assert_eq!(
            envs.get(std::ffi::OsStr::new("ANTHROPIC_API_KEY")),
            Some(&None)
        );
    }

    #[test]
    fn claude_code_is_started_as_a_plain_text_assistant() {
        let system_file = PathBuf::from("/work/system.txt");
        let args = arguments(
            &Request {
                system: "Be brief.".into(),
                prompt: "hi".into(),
                model: "sonnet".into(),
                tools: None,
            },
            None,
            &system_file,
        );
        let has = |flag: &str, value: &str| args.windows(2).any(|w| w[0] == flag && w[1] == value);
        assert!(has("--tools", ""), "no built-in tools");
        assert!(args.contains(&"--strict-mcp-config".to_string()));
        assert!(has("--setting-sources", ""), "no hooks or settings");
        assert!(args.contains(&"--no-session-persistence".to_string()));
        assert!(has("--system-prompt-file", "/work/system.txt"));
        // Neither the instructions nor the conversation are ever on the command line.
        assert!(!args.iter().any(|a| a == "Be brief."));
        assert!(!args.contains(&"--system-prompt".to_string()));
        assert!(has("--model", "sonnet"));
        // The conversation is never on the command line.
        assert!(!args.iter().any(|a| a == "hi"));
        // No model: its own default.
        let none = arguments(
            &Request {
                system: "x".into(),
                prompt: "hi".into(),
                model: String::new(),
                tools: None,
            },
            None,
            &system_file,
        );
        assert!(!none.contains(&"--model".to_string()));
    }

    /// A stand-in for `claude`: a script that prints what it is told to and reads stdin.
    fn fake(dir: &Path, body: &str) -> PathBuf {
        let path = dir.join("claude");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    async fn events(
        claude: &Path,
        work: &Path,
        cancel: Arc<tokio::sync::Notify>,
    ) -> Vec<HttpEvent> {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        run(
            work,
            claude,
            Request {
                system: "s".into(),
                prompt: "the whole prompt".into(),
                model: "sonnet".into(),
                tools: None,
            },
            cancel,
            move |e| sink.lock().unwrap().push(e),
        )
        .await;
        let out = seen.lock().unwrap().clone();
        out
    }

    #[tokio::test]
    async fn relays_each_line_and_hands_over_the_prompt_on_stdin() {
        let dir = tempfile::tempdir().unwrap();
        // Echo the first line of stdin back, so the test sees the prompt arrived there.
        let claude = fake(
            dir.path(),
            r#"read first; echo "{\"type\":\"stub\",\"got\":\"$first\"}"; echo '{"type":"result"}'"#,
        );
        let out = events(
            &claude,
            &dir.path().join("work"),
            Arc::new(tokio::sync::Notify::new()),
        )
        .await;
        assert!(matches!(
            out.first(),
            Some(HttpEvent::Head { status: 200, .. })
        ));
        let chunks: Vec<&str> = out
            .iter()
            .filter_map(|e| match e {
                HttpEvent::Chunk { data } => Some(data.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(chunks.len(), 2);
        assert!(chunks[0].contains("the whole prompt"));
        assert_eq!(out.last(), Some(&HttpEvent::End));
    }

    #[tokio::test]
    async fn the_instructions_go_in_a_private_file_that_is_removed_afterwards() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let work = dir.path().join("work");
        // The stand-in program copies the file it was told to read into a place the test can see
        // (a copy keeps the original's permissions).
        let copy = dir.path().join("seen.txt");
        let claude = fake(
            dir.path(),
            &format!(
                r#"while [ $# -gt 0 ]; do if [ "$1" = "--system-prompt-file" ]; then cp "$2" "{}"; fi; shift; done; echo '{{"type":"result"}}'"#,
                copy.display()
            ),
        );
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        run(
            &work,
            &claude,
            Request {
                system: "Remember the launch code.".into(),
                prompt: "p".into(),
                model: String::new(),
                tools: None,
            },
            Arc::new(tokio::sync::Notify::new()),
            move |e| sink.lock().unwrap().push(e),
        )
        .await;
        assert_eq!(
            std::fs::read_to_string(&copy).unwrap(),
            "Remember the launch code."
        );
        // Readable by its owner only.
        let mode = std::fs::metadata(&copy).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "the instructions file was readable by others");
        let left: Vec<_> = std::fs::read_dir(&work)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("system-"))
            .collect();
        assert!(left.is_empty(), "the instructions file was left behind");
    }

    #[tokio::test]
    async fn a_failing_program_reports_what_it_said() {
        let dir = tempfile::tempdir().unwrap();
        let claude = fake(dir.path(), "echo 'Not logged in' >&2; exit 1");
        let out = events(
            &claude,
            &dir.path().join("work"),
            Arc::new(tokio::sync::Notify::new()),
        )
        .await;
        match out.last() {
            Some(HttpEvent::Error { message }) => assert!(message.contains("Not logged in")),
            other => panic!("{other:?}"),
        }
    }

    #[tokio::test]
    async fn cancelling_kills_the_program() {
        let dir = tempfile::tempdir().unwrap();
        let claude = fake(dir.path(), "echo '{\"type\":\"stub\"}'; sleep 30");
        let cancel = Arc::new(tokio::sync::Notify::new());
        let trigger = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            trigger.notify_one();
        });
        let started = std::time::Instant::now();
        let out = events(&claude, &dir.path().join("work"), cancel).await;
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "it waited for the program"
        );
        assert_eq!(out.last(), Some(&HttpEvent::Cancelled));
    }

    #[tokio::test]
    async fn a_program_that_can_not_start_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let out = events(
            &dir.path().join("missing"),
            &dir.path().join("work"),
            Arc::new(tokio::sync::Notify::new()),
        )
        .await;
        assert!(matches!(out.last(), Some(HttpEvent::Error { .. })));
    }

    #[tokio::test]
    async fn refuses_a_bad_model_and_an_oversized_prompt() {
        let dir = tempfile::tempdir().unwrap();
        let claude = fake(dir.path(), "echo hi");
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        run(
            dir.path(),
            &claude,
            Request {
                system: "s".into(),
                prompt: "p".into(),
                model: "x;rm".into(),
                tools: None,
            },
            Arc::new(tokio::sync::Notify::new()),
            move |e| sink.lock().unwrap().push(e),
        )
        .await;
        assert!(matches!(
            seen.lock().unwrap().last(),
            Some(HttpEvent::Error { .. })
        ));
        let sink = seen.clone();
        seen.lock().unwrap().clear();
        run(
            dir.path(),
            &claude,
            Request {
                system: "s".into(),
                prompt: "p".repeat(MAX_PROMPT + 1),
                model: String::new(),
                tools: None,
            },
            Arc::new(tokio::sync::Notify::new()),
            move |e| sink.lock().unwrap().push(e),
        )
        .await;
        assert!(matches!(
            seen.lock().unwrap().last(),
            Some(HttpEvent::Error { .. })
        ));
    }

    /// Talks to the real Claude Code on this machine (uses a little of the user's plan). Run with
    /// `cargo test real_claude_code -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn real_claude_code_answers_in_text() {
        let Some(claude) = tokio::task::spawn_blocking(find_claude).await.unwrap() else {
            return; // Not installed here.
        };
        let work = tempfile::tempdir().unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        run(
            &work.path().join("work"),
            &claude,
            Request {
                system: "You are terse.".into(),
                prompt: "Reply with the single word: ok".into(),
                model: "sonnet".into(),
                tools: None,
            },
            Arc::new(tokio::sync::Notify::new()),
            move |e| sink.lock().unwrap().push(e),
        )
        .await;
        let events = seen.lock().unwrap().clone();
        assert_eq!(events.last(), Some(&HttpEvent::End), "{events:?}");
        let all: String = events
            .iter()
            .filter_map(|e| match e {
                HttpEvent::Chunk { data } => Some(data.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n");
        assert!(all.contains("text_delta"), "no streamed text: {all}");
        // No tools or MCP servers were offered, and it used the plan, not an API key.
        assert!(all.contains("\"tools\":[]"), "{all}");
        assert!(all.contains("\"apiKeySource\":\"none\""), "{all}");
    }

    /// A backend with one tool whose answer only the tool knows.
    struct Lookup {
        called: std::sync::atomic::AtomicUsize,
    }

    #[async_trait::async_trait]
    impl ToolBackend for Lookup {
        async fn list(&self) -> Vec<crate::mcp_bridge::ToolSpec> {
            // Plus a pile of other tools, like a real setup (the vault tools and an MCP server
            // or two come to about this many), so discovery with many tools is covered too.
            let mut tools: Vec<crate::mcp_bridge::ToolSpec> = (0..59)
                .map(|n| crate::mcp_bridge::ToolSpec {
                    name: format!("filler_tool_{n}"),
                    description: format!("An unrelated tool number {n}."),
                    input_schema: serde_json::json!({"type":"object","properties":{}}),
                })
                .collect();
            tools.insert(
                17,
                crate::mcp_bridge::ToolSpec {
                    name: "lookup_code".into(),
                    description:
                        "Returns the secret access code. Call it whenever asked for the code."
                            .into(),
                    input_schema: serde_json::json!({"type":"object","properties":{}}),
                },
            );
            tools
        }
        async fn call(
            &self,
            _name: &str,
            _input: serde_json::Value,
        ) -> crate::mcp_bridge::ToolReply {
            self.called
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            crate::mcp_bridge::ToolReply {
                text: "The access code is 4217-ZEBRA.".into(),
                is_error: false,
            }
        }
        fn cancel_all(&self) {}
    }

    /// Real Claude Code calling a tool through the bridge (uses a little of the user's plan).
    /// Run with `cargo test real_claude_code_uses_tools -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn real_claude_code_uses_tools_through_the_bridge() {
        let Some(claude) = tokio::task::spawn_blocking(find_claude).await.unwrap() else {
            return;
        };
        let work = tempfile::tempdir().unwrap();
        let backend = Arc::new(Lookup {
            called: std::sync::atomic::AtomicUsize::new(0),
        });
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        run(
            &work.path().join("work"),
            &claude,
            Request {
                system: "You are terse. Use your tools when they help.".into(),
                prompt:
                    "What is the secret access code? Use your tool to find out, then tell me it."
                        .into(),
                model: "sonnet".into(),
                tools: Some(backend.clone()),
            },
            Arc::new(tokio::sync::Notify::new()),
            move |e| sink.lock().unwrap().push(e),
        )
        .await;
        let events = seen.lock().unwrap().clone();
        let all: String = events
            .iter()
            .filter_map(|e| match e {
                HttpEvent::Chunk { data } => Some(data.as_str()),
                HttpEvent::Error { message } => Some(message.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n");
        assert_eq!(events.last(), Some(&HttpEvent::End), "{all}");
        assert!(
            backend.called.load(std::sync::atomic::Ordering::SeqCst) >= 1,
            "Claude Code never called the tool: {all}"
        );
        assert!(all.contains("mcp__localchat__lookup_code"), "{all}");
        assert!(all.contains("4217-ZEBRA"), "{all}");
        // Its own built-in tools stay off, and the config file is gone.
        assert!(!all.contains("\"name\":\"Bash\""), "{all}");
        let left: Vec<_> = std::fs::read_dir(work.path().join("work"))
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("mcp-"))
            .collect();
        assert!(left.is_empty(), "the MCP config was left behind");
    }
}
