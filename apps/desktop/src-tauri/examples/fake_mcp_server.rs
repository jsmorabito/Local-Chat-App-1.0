//! A tiny MCP server for the app's tests (task 6.1): newline-delimited JSON-RPC on stdio, with
//! tools that echo, fail, hang, report their environment and crash. Not part of the app.

use serde_json::{json, Value};
use std::io::{BufRead, Write};

fn reply(id: &Value, result: Value) {
    let msg = json!({"jsonrpc": "2.0", "id": id, "result": result});
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{msg}");
    let _ = out.flush();
}

fn text(t: &str, is_error: bool) -> Value {
    json!({"content": [{"type": "text", "text": t}], "isError": is_error})
}

fn main() {
    let tools = json!([
        {"name": "echo", "description": "Say the text back", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}}},
        {"name": "fail", "description": "Always fails", "inputSchema": {"type": "object"}},
        {"name": "slow", "description": "Takes 30 seconds", "inputSchema": {"type": "object"}},
        {"name": "env", "description": "Reports two environment variables", "inputSchema": {"type": "object"}},
        {"name": "crash", "description": "Exits", "inputSchema": {"type": "object"}}
    ]);
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(id) = msg.get("id").cloned() else {
            continue;
        }; // a notification
        let params = msg.get("params").cloned().unwrap_or(Value::Null);
        match msg["method"].as_str().unwrap_or("") {
            "initialize" => reply(
                &id,
                json!({
                    "protocolVersion": params["protocolVersion"],
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "fake", "version": "1.0.0"}
                }),
            ),
            "ping" => reply(&id, json!({})),
            "tools/list" => reply(&id, json!({"tools": tools})),
            "tools/call" => {
                let args = &params["arguments"];
                match params["name"].as_str().unwrap_or("") {
                    "echo" => reply(&id, text(args["text"].as_str().unwrap_or(""), false)),
                    "fail" => reply(&id, text("it broke", true)),
                    "slow" => {
                        std::thread::sleep(std::time::Duration::from_secs(30));
                        reply(&id, text("finally", false));
                    }
                    "env" => {
                        let get = |k: &str| std::env::var(k).unwrap_or_else(|_| "(unset)".into());
                        reply(
                            &id,
                            text(
                                &format!(
                                    "FAKE_TOKEN={} PARENT_SECRET={}",
                                    get("FAKE_TOKEN"),
                                    get("LOCAL_CHAT_PARENT_SECRET")
                                ),
                                false,
                            ),
                        );
                    }
                    "crash" => std::process::exit(3),
                    other => reply(&id, text(&format!("no tool {other}"), true)),
                }
            }
            _ => {
                let msg = json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "Method not found"}});
                println!("{msg}");
            }
        }
    }
}
