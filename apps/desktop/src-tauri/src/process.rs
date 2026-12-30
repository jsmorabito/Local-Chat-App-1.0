//! Running a command for a tool (task 5.5): a clean environment, a working directory the path
//! guard approved, a timeout, a cap on the output kept, and cancel. The command runs in its own
//! process group, and the whole group is killed when it ends, times out or is cancelled, so a
//! command can't leave processes running in the background.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::sync::Notify;

/// A command a tool wants run, prepared while the guard checked its directory.
#[derive(Debug, Clone)]
pub struct ProcessJob {
    pub program: String,
    pub args: Vec<String>,
    /// Absolute, inside an approved folder (the gate checked it).
    pub cwd: PathBuf,
    pub timeout: Duration,
    /// Output kept, stdout and stderr together; the rest is counted but dropped.
    pub max_output: usize,
    /// `PATH` for the command in place of the app's own (a coding chat's login shell).
    pub path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessResult {
    /// None when it was killed (timeout or cancel) or ended by a signal.
    pub exit_code: Option<i32>,
    pub output: String,
    /// Bytes produced in all, including any dropped.
    pub total_bytes: usize,
    pub timed_out: bool,
    pub cancelled: bool,
}

/// Only these variables reach the command: no API keys or tokens from the app's environment.
const KEPT_ENV: [&str; 4] = ["PATH", "HOME", "LANG", "USER"];

pub fn kill_group(pid: Option<u32>) {
    if let Some(pid) = pid.and_then(|p| i32::try_from(p).ok()) {
        // SAFETY: kill(2) with a negative pid signals the process group we created; it has no
        // memory-safety preconditions. An already empty group just returns ESRCH.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
}

/// Kill the group until it is empty. A process that was forking when the first kill arrived can
/// leave a child behind, so the group is signalled again a few times, until there is nobody left.
pub async fn kill_group_until_empty(pid: Option<u32>) {
    let Some(pid) = pid.and_then(|p| i32::try_from(p).ok()) else {
        return;
    };
    for _ in 0..6 {
        // SAFETY: as in `kill_group`. A non-zero result (ESRCH) means no process is left in it.
        let signalled = unsafe { libc::kill(-pid, libc::SIGKILL) } == 0;
        if !signalled {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// The command for a program: a clean environment, no stdin, piped output, and its own process
/// group so the whole group can be killed. Shared by `run` and the background commands.
pub fn build_command(
    program: &str,
    args: &[String],
    cwd: &std::path::Path,
) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .env_clear()
        .env("TERM", "dumb")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .process_group(0)
        .kill_on_drop(true);
    for key in KEPT_ENV {
        if let Ok(v) = std::env::var(key) {
            cmd.env(key, v);
        }
    }
    cmd
}

pub async fn run(job: &ProcessJob, cancel: Arc<Notify>) -> Result<ProcessResult, String> {
    let mut cmd = build_command(&job.program, &job.args, &job.cwd);
    if let Some(path) = &job.path {
        cmd.env("PATH", path);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Couldn't start the command: {e}"))?;
    let pid = child.id();

    let buf = Arc::new(Mutex::new((Vec::<u8>::new(), 0usize)));
    let mut readers = Vec::new();
    let stdout = child
        .stdout
        .take()
        .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>);
    let stderr = child
        .stderr
        .take()
        .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>);
    for mut stream in [stdout, stderr].into_iter().flatten() {
        let buf = buf.clone();
        let max = job.max_output;
        readers.push(tokio::spawn(async move {
            let mut chunk = [0u8; 8192];
            while let Ok(n) = stream.read(&mut chunk).await {
                if n == 0 {
                    break;
                }
                if let Ok(mut b) = buf.lock() {
                    b.1 += n;
                    let room = max.saturating_sub(b.0.len());
                    let keep = n.min(room);
                    b.0.extend_from_slice(&chunk[..keep]);
                }
            }
        }));
    }

    let (mut timed_out, mut cancelled) = (false, false);
    let status = tokio::select! {
        s = child.wait() => s.ok(),
        _ = tokio::time::sleep(job.timeout) => { timed_out = true; None }
        _ = cancel.notified() => { cancelled = true; None }
    };
    // Whatever happened, nothing it started keeps running.
    kill_group(pid);
    let status = match status {
        Some(s) => Some(s),
        None => child.wait().await.ok(),
    };
    // Reaped first: a killed shell that is still a zombie would count as a member of the group.
    kill_group_until_empty(pid).await;
    for r in readers {
        let _ = tokio::time::timeout(Duration::from_secs(2), r).await;
    }
    let (bytes, total) = buf.lock().map(|b| (b.0.clone(), b.1)).unwrap_or_default();
    Ok(ProcessResult {
        exit_code: if timed_out || cancelled {
            None
        } else {
            status.and_then(|s| s.code())
        },
        output: String::from_utf8_lossy(&bytes).into_owned(),
        total_bytes: total,
        timed_out,
        cancelled,
    })
}
