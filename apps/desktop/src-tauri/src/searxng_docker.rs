//! "Set up search for me" (D22): run SearXNG in Docker for the user, on this computer only.
//!
//! This runs only when the user presses the button; the model can't start it. It does exactly
//! this and nothing else: write `searxng/settings.yml` in the app's config folder (JSON output on,
//! a random secret key, no bot limiter), then `docker run` the `searxng/searxng` image as a
//! container named `local-chat-searxng`, published on `127.0.0.1` only, and use its address for
//! web search. Docker itself is the user's: the app never installs it.

use std::path::{Path, PathBuf};
use std::time::Duration;

pub const CONTAINER: &str = "local-chat-searxng";
const IMAGE: &str = "searxng/searxng";
const PREFERRED_PORT: u16 = 8080;
/// The first run downloads the image, which can take a while.
const RUN_TIMEOUT: Duration = Duration::from_secs(600);
const QUICK_TIMEOUT: Duration = Duration::from_secs(10);
const READY_TIMEOUT: Duration = Duration::from_secs(60);
const DOCKER_START_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// "missing" (no docker program), "not-running" (installed, daemon off) or "ready".
    pub docker: &'static str,
    /// "none", "stopped" or "running": the container this app made.
    pub container: &'static str,
    /// Docker Desktop is installed, so setting up can start it.
    pub can_launch: bool,
}

/// Docker Desktop's app, where it is usually installed.
pub fn docker_app() -> Option<PathBuf> {
    let mut places = vec![PathBuf::from("/Applications/Docker.app")];
    if let Some(home) = std::env::var_os("HOME") {
        places.push(Path::new(&home).join("Applications/Docker.app"));
    }
    places.into_iter().find(|p| p.is_dir())
}

/// The `docker` program. A Mac app doesn't get the shell's PATH, so the usual places are tried.
pub fn find_docker() -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    for fixed in [
        "/usr/local/bin",
        "/opt/homebrew/bin",
        "/Applications/Docker.app/Contents/Resources/bin",
    ] {
        dirs.push(PathBuf::from(fixed));
    }
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".docker/bin"));
        dirs.push(Path::new(&home).join(".rd/bin"));
    }
    dirs.into_iter()
        .map(|d| d.join("docker"))
        .find(|p| is_exe(p))
}

fn is_exe(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

struct Out {
    ok: bool,
    text: String,
}

async fn docker(program: &Path, args: &[&str], timeout: Duration) -> Result<Out, String> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .env_clear()
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    // Docker needs to know where its settings and daemon are, and nothing else of ours.
    for key in [
        "PATH",
        "HOME",
        "USER",
        "LANG",
        "TMPDIR",
        "DOCKER_HOST",
        "DOCKER_CONFIG",
        "DOCKER_CONTEXT",
    ] {
        if let Ok(v) = std::env::var(key) {
            cmd.env(key, v);
        }
    }
    let run = cmd.output();
    let output = tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| "Docker took too long to answer".to_string())?
        .map_err(|e| format!("Couldn't run Docker: {e}"))?;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Ok(Out {
        ok: output.status.success(),
        text: text.trim().to_string(),
    })
}

/// "none", "stopped" or "running", from `docker ps -a --format {{.State}}` output.
fn container_state(output: &str) -> &'static str {
    match output.lines().next().map(str::trim) {
        Some("running") => "running",
        Some(s) if !s.is_empty() => "stopped",
        _ => "none",
    }
}

async fn container_status(program: &Path) -> &'static str {
    let name = format!("name=^/{CONTAINER}$");
    match docker(
        program,
        &["ps", "-a", "--filter", &name, "--format", "{{.State}}"],
        QUICK_TIMEOUT,
    )
    .await
    {
        Ok(o) if o.ok => container_state(&o.text),
        _ => "none",
    }
}

pub async fn status(program: Option<&Path>) -> Status {
    let can_launch = docker_app().is_some();
    let Some(program) = program else {
        return Status {
            docker: "missing",
            container: "none",
            can_launch,
        };
    };
    match docker(
        program,
        &["info", "--format", "{{.ServerVersion}}"],
        QUICK_TIMEOUT,
    )
    .await
    {
        Ok(o) if o.ok => Status {
            docker: "ready",
            container: container_status(program).await,
            can_launch,
        },
        _ => Status {
            docker: "not-running",
            container: "none",
            can_launch,
        },
    }
}

/// The settings file for the container. `secret` signs SearXNG's own cookies; it is random per
/// install and kept when the file is written again.
pub fn settings_yaml(secret: &str) -> String {
    format!(
        "# Written by Local Chat for its own SearXNG. Local Chat needs json in search.formats.\n\
         use_default_settings: true\n\
         server:\n  secret_key: \"{secret}\"\n  limiter: false\n  image_proxy: false\n\
         search:\n  formats:\n    - html\n    - json\n"
    )
}

fn existing_secret(yaml: &str) -> Option<String> {
    yaml.lines()
        .find_map(|l| l.trim().strip_prefix("secret_key:"))
        .map(|v| v.trim().trim_matches('"').to_string())
        .filter(|v| v.len() >= 32 && v.chars().all(|c| c.is_ascii_hexdigit()))
}

fn random_secret() -> String {
    use std::io::Read;
    let mut bytes = [0u8; 32];
    let read = std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut bytes));
    // Without a random source the key would be guessable; refuse by using the clock and pid as
    // a last resort rather than a fixed text. (This path isn't expected on macOS or Linux.)
    if read.is_err() {
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        bytes[..16].copy_from_slice(&t.to_le_bytes());
        bytes[16..20].copy_from_slice(&std::process::id().to_le_bytes());
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn write_settings(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't make the SearXNG folder: {e}"))?;
    let file = dir.join("settings.yml");
    let secret = std::fs::read_to_string(&file)
        .ok()
        .and_then(|y| existing_secret(&y))
        .unwrap_or_else(random_secret);
    std::fs::write(&file, settings_yaml(&secret))
        .map_err(|e| format!("Couldn't write SearXNG's settings: {e}"))
}

fn port_is_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn pick_port() -> Result<u16, String> {
    if port_is_free(PREFERRED_PORT) {
        return Ok(PREFERRED_PORT);
    }
    std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .map_err(|e| format!("No free port for SearXNG: {e}"))
}

/// The arguments of `docker run`: published on loopback only, restarted with Docker.
fn run_args(port: u16, settings_dir: &Path) -> Vec<String> {
    vec![
        "run".into(),
        "-d".into(),
        "--name".into(),
        CONTAINER.into(),
        "--restart".into(),
        "unless-stopped".into(),
        "-p".into(),
        format!("127.0.0.1:{port}:8080"),
        "-v".into(),
        format!("{}:/etc/searxng", settings_dir.display()),
        IMAGE.into(),
    ]
}

/// "127.0.0.1:8080" or "0.0.0.0:49153" from `docker port` output -> the port.
fn parse_port(output: &str) -> Option<u16> {
    output
        .lines()
        .find_map(|l| l.trim().rsplit(':').next()?.parse().ok())
}

fn docker_problem(out: &str) -> String {
    let first = out
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("");
    format!("Docker couldn't start SearXNG: {first}")
}

/// Make SearXNG run in Docker and return its address. Starts the container the app made before
/// if there is one, else makes it (the first time this downloads the image).
///
/// If Docker isn't running and `app` is Docker Desktop, it is started and waited for.
pub async fn set_up(
    program: &Path,
    config_dir: &Path,
    wait: bool,
    app: Option<&Path>,
) -> Result<String, String> {
    let mut st = status(Some(program)).await;
    if st.docker != "ready" {
        let Some(app) = app else {
            return Err("Docker is installed but isn't running. Open Docker Desktop, wait until it says it is running, then try again.".into());
        };
        let _ = tokio::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(app)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .await;
        let deadline = tokio::time::Instant::now() + DOCKER_START_TIMEOUT;
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            st = status(Some(program)).await;
            if st.docker == "ready" {
                break;
            }
            if tokio::time::Instant::now() > deadline {
                return Err(
                    "Docker is starting but isn't ready yet. Give it a minute, then try again."
                        .into(),
                );
            }
        }
    }
    let dir = config_dir.join("searxng");
    write_settings(&dir)?;
    let port = match st.container {
        "none" => {
            let port = pick_port()?;
            let args = run_args(port, &dir);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let out = docker(program, &args, RUN_TIMEOUT).await?;
            if !out.ok {
                return Err(docker_problem(&out.text));
            }
            port
        }
        existing => {
            if existing == "stopped" {
                let out = docker(program, &["start", CONTAINER], QUICK_TIMEOUT).await?;
                if !out.ok {
                    return Err(docker_problem(&out.text));
                }
            }
            // The settings file changed (or not); a restart makes the container read it.
            let _ = docker(program, &["restart", CONTAINER], QUICK_TIMEOUT * 3).await;
            let out = docker(program, &["port", CONTAINER, "8080/tcp"], QUICK_TIMEOUT).await?;
            parse_port(&out.text).ok_or("Couldn't tell which port SearXNG is on")?
        }
    };
    let url = format!("http://127.0.0.1:{port}");
    if wait {
        let deadline = tokio::time::Instant::now() + READY_TIMEOUT;
        loop {
            if crate::web_search::probe(&url).await.state == "ok" {
                break;
            }
            if tokio::time::Instant::now() > deadline {
                return Err("SearXNG started but didn't answer within a minute. Try Test again in a moment.".into());
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A stand-in `docker` that logs its arguments and answers from simple rules.
    fn fake_docker(dir: &Path, info_ok: bool, state: &str) -> PathBuf {
        let log = dir.join("log");
        let script = dir.join("docker");
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\necho \"$@\" >> {log}\ncase \"$1\" in\n  info) {info} ;;\n  ps) echo '{state}' ;;\n  port) echo '0.0.0.0:49153' ;;\n  *) ;;\nesac\n",
                log = log.display(),
                info = if info_ok { "echo 27.0.0" } else { "echo 'Cannot connect' >&2; exit 1" },
            ),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        script
    }

    fn calls(dir: &Path) -> Vec<String> {
        std::fs::read_to_string(dir.join("log"))
            .unwrap_or_default()
            .lines()
            .map(String::from)
            .collect()
    }

    #[test]
    fn settings_turn_json_on_and_keep_the_secret() {
        let y = settings_yaml(&"ab".repeat(32));
        assert!(y.contains("- json") && y.contains("limiter: false"));
        assert_eq!(existing_secret(&y).unwrap(), "ab".repeat(32));
        let tmp = tempfile::tempdir().unwrap();
        write_settings(tmp.path()).unwrap();
        let first = std::fs::read_to_string(tmp.path().join("settings.yml")).unwrap();
        write_settings(tmp.path()).unwrap();
        let second = std::fs::read_to_string(tmp.path().join("settings.yml")).unwrap();
        assert_eq!(first, second, "the secret is kept");
        assert_ne!(existing_secret(&first).unwrap(), "ab".repeat(32));
    }

    #[test]
    fn the_container_is_published_on_loopback_only() {
        let args = run_args(8080, Path::new("/cfg/searxng")).join(" ");
        assert!(args.contains("-p 127.0.0.1:8080:8080"), "{args}");
        assert!(
            args.contains("--name local-chat-searxng")
                && args.contains("/cfg/searxng:/etc/searxng")
        );
        assert_eq!(container_state(""), "none");
        assert_eq!(container_state("running\n"), "running");
        assert_eq!(container_state("exited"), "stopped");
        assert_eq!(parse_port("0.0.0.0:49153\n[::]:49153"), Some(49153));
    }

    #[tokio::test]
    async fn reports_missing_stopped_and_ready_docker() {
        assert_eq!(status(None).await.docker, "missing");
        let tmp = tempfile::tempdir().unwrap();
        let off = fake_docker(tmp.path(), false, "");
        assert_eq!(status(Some(&off)).await.docker, "not-running");
        let tmp = tempfile::tempdir().unwrap();
        let on = fake_docker(tmp.path(), true, "running");
        let s = status(Some(&on)).await;
        assert_eq!((s.docker, s.container), ("ready", "running"));
    }

    #[tokio::test]
    async fn set_up_runs_the_container_once_and_returns_its_address() {
        let tmp = tempfile::tempdir().unwrap();
        let bin = tempfile::tempdir().unwrap();
        let docker = fake_docker(bin.path(), true, "");
        let url = set_up(&docker, tmp.path(), false, None).await.unwrap();
        assert!(url.starts_with("http://127.0.0.1:"), "{url}");
        assert!(tmp.path().join("searxng/settings.yml").exists());
        let run: Vec<_> = calls(bin.path())
            .into_iter()
            .filter(|c| c.starts_with("run "))
            .collect();
        assert_eq!(run.len(), 1);
        assert!(run[0].contains("searxng/searxng") && run[0].contains("127.0.0.1:"));
    }

    #[tokio::test]
    async fn set_up_starts_the_container_it_made_before_instead_of_a_second_one() {
        let tmp = tempfile::tempdir().unwrap();
        let bin = tempfile::tempdir().unwrap();
        let docker = fake_docker(bin.path(), true, "exited");
        let url = set_up(&docker, tmp.path(), false, None).await.unwrap();
        assert_eq!(url, "http://127.0.0.1:49153");
        let log = calls(bin.path());
        assert!(log.iter().any(|c| c == "start local-chat-searxng"));
        assert!(!log.iter().any(|c| c.starts_with("run ")));
    }

    #[tokio::test]
    async fn set_up_says_what_to_do_when_docker_is_off() {
        let tmp = tempfile::tempdir().unwrap();
        let bin = tempfile::tempdir().unwrap();
        let docker = fake_docker(bin.path(), false, "");
        let err = set_up(&docker, tmp.path(), false, None).await.unwrap_err();
        assert!(err.contains("Open Docker Desktop"), "{err}");
        assert!(!tmp.path().join("searxng").exists(), "nothing was written");
    }
}
