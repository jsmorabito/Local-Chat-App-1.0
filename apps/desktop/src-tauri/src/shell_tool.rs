//! The shell tool (build plan task 5.5): run one command with `/bin/sh -c`.
//!
//! - It is an **execute** tool, so the gate asks every time in Manual and Accept edits, refuses
//!   it in Plan, and runs it unasked only in Bypass the user confirmed (D5, D13).
//! - It is off until the user turns it on in Settings (not even offered to the model before).
//! - It runs in a folder inside an approved library (checked by the path guard like any path),
//!   with a clean environment (no API keys), a time limit, an output cap, and cancel; the whole
//!   process group is killed when it ends.
//!
//! A shell can reach anything the user's account can, whatever its working directory: that is
//! why it always asks first outside Bypass, and why the approval shows the exact command
//! (docs/decisions.md D14).

use serde_json::{json, Value};
use std::time::Duration;

use crate::gate::{Action, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::process::ProcessJob;

pub const DEFAULT_TIMEOUT_SECS: u64 = 60;
pub const MAX_TIMEOUT_SECS: u64 = 600;
pub const MAX_OUTPUT_BYTES: usize = 64 * 1024;
pub const MAX_COMMAND_CHARS: usize = 10_000;

pub struct RunCommand;

struct Request<'a> {
    library: crate::gate::LibraryRef,
    cwd: String,
    command: &'a str,
    timeout: Duration,
}

fn request<'a>(input: &'a Value, env: &ToolEnv) -> Result<Request<'a>, String> {
    if !env.shell_enabled {
        return Err(
            "Running commands is turned off. The user can turn it on in Settings › Permissions."
                .into(),
        );
    }
    let command = input
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .ok_or("A command is required")?;
    if command.chars().count() > MAX_COMMAND_CHARS || command.contains('\0') {
        return Err("That command is too long".into());
    }
    let library = env
        .library(input.get("library").and_then(Value::as_str))?
        .clone();
    let cwd = input
        .get("cwd")
        .and_then(Value::as_str)
        .map(|c| c.trim().trim_end_matches('/'))
        .filter(|c| !c.is_empty())
        .unwrap_or(".")
        .to_string();
    let secs = input
        .get("timeout_seconds")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_TIMEOUT_SECS)
        .clamp(1, MAX_TIMEOUT_SECS);
    Ok(Request {
        library,
        cwd,
        command,
        timeout: Duration::from_secs(secs),
    })
}

impl Tool for RunCommand {
    fn name(&self) -> &str {
        "run_command"
    }
    fn description(&self) -> &str {
        "Run a shell command (sh -c) in a folder of a library and return its exit code and output (stdout and stderr, up to 64 KB). The user approves each command. Time limit 60 s by default, at most 600 s."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "command": {"type": "string"},
                "library": {"type": "string"},
                "cwd": {"type": "string", "description": "Folder inside the library to run in; the library's root by default"},
                "timeout_seconds": {"type": "integer", "minimum": 1, "maximum": MAX_TIMEOUT_SECS}
            },
            "required": ["command"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let r = request(input, env)?;
        let place = if r.cwd == "." {
            r.library.label.clone()
        } else {
            format!("{}/{}", r.library.label, r.cwd)
        };
        Ok(Action {
            kind: ToolKind::Execute,
            summary: format!("Run a command in {place}"),
            details: format!("{}\n\n(time limit {} s)", r.command, r.timeout.as_secs()),
            targets: vec![Target {
                library_id: Some(r.library.id),
                path: r.cwd,
            }],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let r = request(input, ctx.env)?;
        let dir = ctx
            .guard
            .resolve(Some(&r.library.id), &r.cwd)
            .map_err(|e| e.to_string())?;
        if !dir.absolute.is_dir() {
            return Err(format!(
                "There is no folder {} in {}",
                r.cwd, r.library.label
            ));
        }
        Ok(())
    }
    fn prepare_process(
        &self,
        input: &Value,
        ctx: &ToolContext,
    ) -> Option<Result<ProcessJob, String>> {
        Some((|| {
            let r = request(input, ctx.env)?;
            let dir = ctx
                .guard
                .resolve(Some(&r.library.id), &r.cwd)
                .map_err(|e| e.to_string())?;
            if !dir.absolute.is_dir() {
                return Err(format!(
                    "There is no folder {} in {}",
                    r.cwd, r.library.label
                ));
            }
            Ok(ProcessJob {
                program: "/bin/sh".into(),
                args: vec!["-c".into(), r.command.to_string()],
                cwd: dir.absolute,
                timeout: r.timeout,
                max_output: MAX_OUTPUT_BYTES,
                path: ctx.env.code.as_ref().and_then(|c| c.command_path.clone()),
            })
        })())
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: run_command runs as a process".into())
    }
}

#[cfg(test)]
mod tests {
    //! Every command here runs in a fresh temporary folder (build plan 5.5).
    use super::*;
    use crate::gate::{Answer, CallRequest, Gate, LibraryRef, Outcome, OutcomeStatus};
    use crate::pathguard::PathGuard;
    use std::fs;
    use std::sync::{Arc, Mutex};

    struct Fx {
        _tmp: tempfile::TempDir,
        root: std::path::PathBuf,
        guard: Mutex<PathGuard>,
        gate: Arc<Gate>,
        env: ToolEnv,
    }

    fn fx(shell: bool) -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(tmp.path()).unwrap().join("lib");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("l", &root).unwrap();
        let mut gate = Gate::default();
        gate.register(Box::new(RunCommand));
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "l".into(),
                label: "Lib".into(),
            }],
            shell_enabled: shell,
            ..Default::default()
        };
        Fx {
            _tmp: tmp,
            root,
            guard: Mutex::new(guard),
            gate: Arc::new(gate),
            env,
        }
    }

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }

    fn req(mode: &str, input: Value) -> CallRequest {
        CallRequest {
            invocation_id: "s1".into(),
            chat_key: "c".into(),
            mode: mode.into(),
            name: "run_command".into(),
            input,
        }
    }

    /// Run in Manual, allowing it when asked; returns the outcome and whether it asked.
    fn allowed(f: &Fx, input: Value) -> (Outcome, bool) {
        let gate = f.gate.clone();
        let mut asked = false;
        let out = rt().block_on(async {
            let call = f
                .gate
                .call(&f.guard, &f.env, req("manual", input), |_| asked = true);
            let allow = async {
                for _ in 0..50 {
                    if gate.answer("s1", Answer::Allow).is_ok() {
                        break;
                    }
                    tokio::task::yield_now().await;
                }
            };
            tokio::join!(call, allow).0
        });
        (out, asked)
    }

    #[test]
    fn runs_in_the_library_after_approval_with_a_clean_environment() {
        let f = fx(true);
        std::env::set_var("LOCAL_CHAT_TEST_SECRET", "should-not-leak");
        let (out, asked) = allowed(
            &f,
            json!({"command": "pwd; echo hi >&2; printenv LOCAL_CHAT_TEST_SECRET; echo done", "cwd": "sub"}),
        );
        assert!(asked, "a command ran without asking in Manual");
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        let text = out.result.unwrap();
        assert!(text.starts_with("Exit code 0"));
        assert!(text.contains(&f.root.join("sub").to_string_lossy().to_string()));
        assert!(text.contains("hi") && text.contains("done"));
        assert!(!text.contains("should-not-leak"));
    }

    #[test]
    fn reports_failures_with_the_exit_code() {
        let f = fx(true);
        let (out, _) = allowed(&f, json!({"command": "echo nope; exit 3"}));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(out.result.unwrap().starts_with("Exit code 3\n\nnope"));
    }

    #[test]
    fn stops_at_the_time_limit_and_kills_what_it_started() {
        let f = fx(true);
        let marker = f.root.join("leftover");
        let cmd = format!("(sleep 2; touch '{}') & sleep 30", marker.display());
        let start = std::time::Instant::now();
        let (out, _) = allowed(&f, json!({"command": cmd, "timeout_seconds": 1}));
        assert!(start.elapsed() < std::time::Duration::from_secs(10));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(out.result.unwrap().starts_with("Stopped after 1 s"));
        std::thread::sleep(std::time::Duration::from_secs(3));
        assert!(
            !marker.exists(),
            "a background process outlived the command"
        );
    }

    #[test]
    fn caps_the_output() {
        let f = fx(true);
        let (out, _) = allowed(
            &f,
            json!({"command": "head -c 200000 /dev/zero | tr '\\\\0' a"}),
        );
        let text = out.result.unwrap();
        assert!(
            text.contains("[output cut: 65536 of 200000 bytes kept]"),
            "{}",
            &text[text.len().saturating_sub(80)..]
        );
        assert!(text.len() < 70 * 1024);
    }

    #[test]
    fn cancel_stops_a_running_command() {
        let f = fx(true);
        let gate = f.gate.clone();
        let start = std::time::Instant::now();
        let out = rt().block_on(async {
            let call = f.gate.call(
                &f.guard,
                &f.env,
                req("accept-edits", json!({"command": "sleep 30"})),
                |_| {},
            );
            let control = async {
                // Approve, then cancel once it is running.
                for _ in 0..50 {
                    if gate.answer("s1", Answer::Allow).is_ok() {
                        break;
                    }
                    tokio::task::yield_now().await;
                }
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                gate.cancel("s1");
            };
            tokio::join!(call, control).0
        });
        assert_eq!(out.status, OutcomeStatus::Cancelled);
        assert!(start.elapsed() < std::time::Duration::from_secs(10));
    }

    #[test]
    fn modes_decide_and_folders_are_checked() {
        let f = fx(true);
        // Plan refuses it without asking.
        let out = rt().block_on(f.gate.call(
            &f.guard,
            &f.env,
            req("plan", json!({"command": "echo x"})),
            |_| panic!("asked"),
        ));
        assert_eq!(out.status, OutcomeStatus::Denied);
        // Bypass confirmed: no question.
        f.gate.confirm_bypass("c");
        let out = rt().block_on(f.gate.call(
            &f.guard,
            &f.env,
            req("bypass", json!({"command": "echo free"})),
            |_| panic!("asked"),
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
        // Working directories outside the rules are blocked before anything runs.
        for cwd in ["..", ".obsidian", "/tmp", "../../etc"] {
            let out = rt().block_on(f.gate.call(
                &f.guard,
                &f.env,
                req("bypass", json!({"command": "touch made-it", "cwd": cwd})),
                |_| panic!("asked"),
            ));
            assert_eq!(out.status, OutcomeStatus::Blocked, "{cwd}: {out:?}");
        }
        let missing = rt().block_on(f.gate.call(
            &f.guard,
            &f.env,
            req("bypass", json!({"command": "true", "cwd": "nope"})),
            |_| {},
        ));
        assert_eq!(missing.status, OutcomeStatus::Error);
        assert!(!f.root.parent().unwrap().join("made-it").exists());
    }

    #[test]
    fn is_off_until_turned_on() {
        let f = fx(false);
        let out = rt().block_on(f.gate.call(
            &f.guard,
            &f.env,
            req("bypass", json!({"command": "echo x"})),
            |_| panic!("asked"),
        ));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(out.result.unwrap().contains("turned off"));
    }
}
