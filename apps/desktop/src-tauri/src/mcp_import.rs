//! Finding MCP servers other apps already have (build plan task 6.2): Claude Desktop, Claude
//! Code, Cursor, Windsurf and VS Code keep them in JSON files in known places. A scan reads only
//! those files (under the given home folder), checks every server like a manually added one,
//! and holds environment and header values here in Rust; the webview gets names only. Nothing
//! is added until the user picks servers on the confirmation screen.

use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::mcp::{build_config, McpSecrets, ServerInput};
use crate::settings::McpServerConfig;

const MAX_CONFIG_BYTES: u64 = 5 * 1024 * 1024;

/// A config file another app keeps MCP servers in.
pub struct Source {
    pub app: &'static str,
    /// Relative to the home folder.
    pub path: &'static str,
    /// The key holding the servers (`mcpServers`, or `servers` for VS Code).
    pub key: &'static str,
}

pub fn sources() -> Vec<Source> {
    let mut s = vec![
        Source {
            app: "Claude Code",
            path: ".claude.json",
            key: "mcpServers",
        },
        Source {
            app: "Cursor",
            path: ".cursor/mcp.json",
            key: "mcpServers",
        },
        Source {
            app: "Windsurf",
            path: ".codeium/windsurf/mcp_config.json",
            key: "mcpServers",
        },
    ];
    if cfg!(target_os = "macos") {
        s.push(Source {
            app: "Claude Desktop",
            path: "Library/Application Support/Claude/claude_desktop_config.json",
            key: "mcpServers",
        });
        s.push(Source {
            app: "VS Code",
            path: "Library/Application Support/Code/User/mcp.json",
            key: "servers",
        });
    } else {
        s.push(Source {
            app: "Claude Desktop",
            path: ".config/Claude/claude_desktop_config.json",
            key: "mcpServers",
        });
        s.push(Source {
            app: "VS Code",
            path: ".config/Code/User/mcp.json",
            key: "servers",
        });
    }
    s
}

/// One server found in another app's config, as the confirmation screen shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    /// Stable within one scan: `<app>/<name>`.
    pub id: String,
    pub app: String,
    /// The file it came from (shown so the user knows where it was read).
    pub file: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env_names: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub header_names: Vec<String>,
    /// A server with the same command and arguments, or URL, is already added.
    pub already_added: bool,
    /// Why it can't be added (unsupported transport, invalid entry).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// A config file that couldn't be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceProblem {
    pub app: String,
    pub file: String,
    pub problem: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub candidates: Vec<Candidate>,
    pub problems: Vec<SourceProblem>,
}

/// What a scan keeps for importing: the input to add and its secret values.
#[derive(Debug, Clone)]
pub struct Found {
    pub input: ServerInput,
    pub secrets: McpSecrets,
}

/// The servers the user picked, as configs to add (new ids) with their secret values. Only ids
/// from the last scan can be picked.
pub fn pick(
    found: &BTreeMap<String, Found>,
    ids: &[String],
) -> Result<Vec<(McpServerConfig, McpSecrets)>, String> {
    ids.iter()
        .map(|id| {
            let f = found
                .get(id)
                .ok_or_else(|| format!("\"{id}\" isn't in the last scan; scan again"))?;
            let config = build_config(
                &crate::mcp::new_server_id(),
                &f.input,
                f.secrets.env.keys().cloned().collect(),
                f.secrets.headers.keys().cloned().collect(),
            )?;
            Ok((config, f.secrets.clone()))
        })
        .collect()
}

/// Remove `//` and `/* */` comments outside strings, and trailing commas (VS Code's JSONC).
pub fn strip_jsonc(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let (mut i, mut in_string, mut escaped) = (0, false, false);
    while i < chars.len() {
        let c = chars[i];
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        match (c, chars.get(i + 1)) {
            ('"', _) => {
                in_string = true;
                out.push(c);
                i += 1;
            }
            ('/', Some('/')) => {
                while i < chars.len() && chars[i] != '\n' {
                    i += 1;
                }
            }
            ('/', Some('*')) => {
                i += 2;
                while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                    i += 1;
                }
                i += 2;
            }
            (',', _) => {
                // A comma followed only by whitespace and a closing bracket is dropped.
                let mut j = i + 1;
                loop {
                    while j < chars.len() && chars[j].is_whitespace() {
                        j += 1;
                    }
                    // Skip comments between the comma and what follows.
                    match (chars.get(j), chars.get(j + 1)) {
                        (Some('/'), Some('/')) => {
                            while j < chars.len() && chars[j] != '\n' {
                                j += 1;
                            }
                        }
                        (Some('/'), Some('*')) => {
                            j += 2;
                            while j + 1 < chars.len() && !(chars[j] == '*' && chars[j + 1] == '/') {
                                j += 1;
                            }
                            j += 2;
                        }
                        _ => break,
                    }
                }
                if !matches!(chars.get(j), Some('}') | Some(']')) {
                    out.push(c);
                }
                i += 1;
            }
            _ => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn string_map(v: Option<&Value>) -> BTreeMap<String, String> {
    v.and_then(Value::as_object)
        .map(|o| {
            o.iter()
                .filter_map(|(k, v)| match v {
                    Value::String(s) => Some((k.clone(), s.clone())),
                    Value::Number(n) => Some((k.clone(), n.to_string())),
                    Value::Bool(b) => Some((k.clone(), b.to_string())),
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default()
}

/// One entry of a `mcpServers` / `servers` object.
fn read_entry(
    app: &str,
    file: &str,
    name: &str,
    entry: &Map<String, Value>,
) -> (Candidate, Option<Found>) {
    let command = entry
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let url = entry
        .get("url")
        .or_else(|| entry.get("serverUrl"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let kind = entry.get("type").and_then(Value::as_str).unwrap_or("");
    let env = string_map(entry.get("env"));
    let headers = string_map(entry.get("headers"));
    let args = strings(entry.get("args"));
    let mut candidate = Candidate {
        id: format!("{app}/{name}"),
        app: app.into(),
        file: file.into(),
        name: name.into(),
        command: command.clone(),
        args: args.clone(),
        env_names: env.keys().cloned().collect(),
        url: if command.is_empty() {
            url.clone()
        } else {
            None
        },
        header_names: headers.keys().cloned().collect(),
        already_added: false,
        problem: None,
    };
    if kind == "sse" {
        candidate.problem =
            Some("Uses the older SSE transport, which Local Chat doesn't support".into());
        return (candidate, None);
    }
    let input = ServerInput {
        name: name.chars().take(60).collect(),
        command: command.clone(),
        args,
        env: Some(env.clone()),
        url: if command.is_empty() { url } else { None },
        headers: Some(if command.is_empty() {
            headers.clone()
        } else {
            BTreeMap::new()
        }),
        enabled: true,
    };
    let env_names = env.keys().cloned().collect();
    let header_names = if command.is_empty() {
        headers.keys().cloned().collect()
    } else {
        vec![]
    };
    match build_config("check", &input, env_names, header_names) {
        Ok(_) => {
            let secrets = McpSecrets {
                env,
                headers: if command.is_empty() {
                    headers
                } else {
                    BTreeMap::new()
                },
            };
            (candidate, Some(Found { input, secrets }))
        }
        Err(e) => {
            candidate.problem = Some(e);
            (candidate, None)
        }
    }
}

fn same_server(c: &Candidate, s: &McpServerConfig) -> bool {
    match (&c.url, &s.url) {
        (Some(a), Some(b)) => crate::mcp::check_url(a).map(|a| a == *b).unwrap_or(false),
        (None, None) => c.command == s.command && c.args == s.args,
        _ => false,
    }
}

/// Look through every known config file under `home`. `existing` marks servers already added.
pub fn scan(home: &Path, existing: &[McpServerConfig]) -> (Scan, BTreeMap<String, Found>) {
    let mut result = Scan::default();
    let mut found = BTreeMap::new();
    for source in sources() {
        let path: PathBuf = home.join(source.path);
        let file = format!("~/{}", source.path);
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let problem = |p: String| SourceProblem {
            app: source.app.into(),
            file: file.clone(),
            problem: p,
        };
        if !meta.is_file() {
            continue;
        }
        if meta.len() > MAX_CONFIG_BYTES {
            result
                .problems
                .push(problem("The file is too large to read".into()));
            continue;
        }
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(e) => {
                result
                    .problems
                    .push(problem(format!("Couldn't read it: {e}")));
                continue;
            }
        };
        let json: Value = match serde_json::from_str(&strip_jsonc(&text)) {
            Ok(v) => v,
            Err(_) => {
                result.problems.push(problem("It isn't valid JSON".into()));
                continue;
            }
        };
        let Some(servers) = json.get(source.key).and_then(Value::as_object) else {
            continue;
        };
        for (name, entry) in servers {
            let Some(entry) = entry.as_object() else {
                continue;
            };
            let (mut candidate, ok) = read_entry(source.app, &file, name, entry);
            candidate.already_added = existing.iter().any(|s| same_server(&candidate, s));
            if let Some(f) = ok {
                found.insert(candidate.id.clone(), f);
            }
            result.candidates.push(candidate);
        }
    }
    (result, found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(home: &Path, rel: &str, text: &str) {
        let p = home.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn desktop_path() -> &'static str {
        if cfg!(target_os = "macos") {
            "Library/Application Support/Claude/claude_desktop_config.json"
        } else {
            ".config/Claude/claude_desktop_config.json"
        }
    }

    fn vscode_path() -> &'static str {
        if cfg!(target_os = "macos") {
            "Library/Application Support/Code/User/mcp.json"
        } else {
            ".config/Code/User/mcp.json"
        }
    }

    #[test]
    fn finds_servers_in_every_known_format() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        write(
            h,
            desktop_path(),
            r#"{"mcpServers": {"github": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": {"GITHUB_TOKEN": "test-secret-1"}}}}"#,
        );
        write(
            h,
            ".claude.json",
            r#"{"numStartups": 3, "mcpServers": {"remote": {"type": "http", "url": "https://mcp.example.com/mcp", "headers": {"Authorization": "Bearer test-secret-2"}}}}"#,
        );
        write(
            h,
            ".cursor/mcp.json",
            r#"{"mcpServers": {"fs": {"command": "npx", "args": ["-y", "server-filesystem", "/tmp"]}}}"#,
        );
        write(
            h,
            ".codeium/windsurf/mcp_config.json",
            r#"{"mcpServers": {"wind": {"serverUrl": "https://wind.example.com/mcp"}}}"#,
        );
        write(h, vscode_path(), "// VS Code allows comments\n{\n  \"servers\": {\n    /* a block */ \"code\": {\"type\": \"stdio\", \"command\": \"uvx\", \"args\": [\"mcp-server-git\",],},\n  },\n}");
        let (scan, found) = scan(h, &[]);
        assert!(scan.problems.is_empty(), "{:?}", scan.problems);
        let mut names: Vec<_> = scan
            .candidates
            .iter()
            .map(|c| (c.app.as_str(), c.name.as_str()))
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                ("Claude Code", "remote"),
                ("Claude Desktop", "github"),
                ("Cursor", "fs"),
                ("VS Code", "code"),
                ("Windsurf", "wind")
            ]
        );
        let github = scan.candidates.iter().find(|c| c.name == "github").unwrap();
        assert_eq!(github.env_names, ["GITHUB_TOKEN"]);
        assert_eq!(github.args, ["-y", "@modelcontextprotocol/server-github"]);
        let remote = scan.candidates.iter().find(|c| c.name == "remote").unwrap();
        assert_eq!(
            (remote.url.as_deref(), remote.header_names.as_slice()),
            (
                Some("https://mcp.example.com/mcp"),
                &["Authorization".to_string()][..]
            )
        );
        assert!(scan.candidates.iter().all(|c| c.problem.is_none()));
        // The values are held for importing, but never in what the webview gets.
        let json = serde_json::to_string(&scan).unwrap();
        assert!(
            !json.contains("test-secret"),
            "a secret reached the scan result"
        );
        assert_eq!(
            found["Claude Desktop/github"].secrets.env["GITHUB_TOKEN"],
            "test-secret-1"
        );
        assert_eq!(
            found["Claude Code/remote"].secrets.headers["Authorization"],
            "Bearer test-secret-2"
        );
    }

    #[test]
    fn marks_problems_duplicates_and_broken_files() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        write(
            h,
            ".cursor/mcp.json",
            r#"{"mcpServers": {
            "old": {"type": "sse", "url": "https://old.example.com/sse"},
            "plain": {"url": "http://example.com/mcp"},
            "nothing": {},
            "same": {"command": "npx", "args": ["-y", "already"]}
        }}"#,
        );
        write(h, ".claude.json", "{ not json");
        let existing = McpServerConfig {
            id: "m-1".into(),
            name: "Mine".into(),
            command: "npx".into(),
            args: vec!["-y".into(), "already".into()],
            env_names: vec![],
            url: None,
            header_names: vec![],
            disabled_tools: vec![],
            trusted_tools: vec![],
            enabled: true,
        };
        let (scan, found) = scan(h, &[existing]);
        let by = |n: &str| scan.candidates.iter().find(|c| c.name == n).unwrap();
        assert!(by("old").problem.as_deref().unwrap().contains("SSE"));
        assert!(by("plain").problem.as_deref().unwrap().contains("https"));
        assert!(by("nothing").problem.is_some());
        assert!(by("same").already_added && by("same").problem.is_none());
        assert!(!found.contains_key("Cursor/old") && found.contains_key("Cursor/same"));
        assert_eq!(scan.problems.len(), 1);
        assert_eq!(scan.problems[0].app, "Claude Code");
        assert!(scan.problems[0].problem.contains("valid JSON"));
    }

    #[test]
    fn imports_only_the_servers_picked() {
        let home = tempfile::tempdir().unwrap();
        write(
            home.path(),
            ".cursor/mcp.json",
            r#"{"mcpServers": {
            "a": {"command": "npx", "args": ["a"], "env": {"A_TOKEN": "test-a"}},
            "b": {"command": "npx", "args": ["b"]}
        }}"#,
        );
        let (_, found) = scan(home.path(), &[]);
        let picked = pick(&found, &["Cursor/a".to_string()]).unwrap();
        assert_eq!(picked.len(), 1);
        let (config, secrets) = &picked[0];
        assert_eq!(
            (config.name.as_str(), config.args.as_slice()),
            ("a", &["a".to_string()][..])
        );
        assert_eq!(config.env_names, ["A_TOKEN"]);
        assert!(config.enabled && config.id.starts_with("m-"));
        assert_eq!(secrets.env["A_TOKEN"], "test-a");
        assert!(pick(&found, &["Cursor/zzz".to_string()])
            .unwrap_err()
            .contains("last scan"));
        assert!(pick(&found, &[]).unwrap().is_empty());
    }

    #[test]
    fn finds_nothing_without_configs() {
        let home = tempfile::tempdir().unwrap();
        let (scan, found) = scan(home.path(), &[]);
        assert!(scan.candidates.is_empty() && scan.problems.is_empty() && found.is_empty());
    }

    #[test]
    fn strips_comments_and_trailing_commas_but_not_inside_strings() {
        let src = "{\"a\": \"http://x // not a comment\", /* c */ \"b\": [1, 2,], // end\n}";
        let v: Value = serde_json::from_str(&strip_jsonc(src)).unwrap();
        assert_eq!(v["a"], "http://x // not a comment");
        assert_eq!(v["b"], serde_json::json!([1, 2]));
        assert_eq!(strip_jsonc("\"a\\\"b,\""), "\"a\\\"b,\"");
    }
}
