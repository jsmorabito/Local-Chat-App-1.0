//! Finds model servers running on this computer, for "Detect local models" in Settings › Models.
//!
//! A provider has to be saved before the webview can make requests through it, so this probes
//! a fixed list of localhost ports itself and reports what answers. It never takes an address
//! from the webview.

use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// A local server answers at once; waiting longer only slows the button down.
const PROBE_TIMEOUT: Duration = Duration::from_millis(1500);
/// Enough to pick from, and a cap on what a misbehaving server can make us hold.
const MAX_MODELS: usize = 200;

/// One place a model server usually listens.
#[derive(Debug, Clone, Copy)]
pub struct Candidate {
    pub preset: &'static str,
    pub label: &'static str,
    pub port: u16,
}

pub const CANDIDATES: [Candidate; 4] = [
    Candidate {
        preset: "ollama",
        label: "Ollama",
        port: 11434,
    },
    Candidate {
        preset: "lmstudio",
        label: "LM Studio",
        port: 1234,
    },
    Candidate {
        preset: "gpt4all",
        label: "GPT4All",
        port: 4891,
    },
    // llama.cpp's own server (and Bonsai's start script) has no preset: it's added as an
    // OpenAI-compatible server with this address. Other tools use 8080 too, so the label says
    // what is known: it speaks the OpenAI API there.
    Candidate {
        preset: "generic",
        label: "OpenAI-compatible server (port 8080)",
        port: 8080,
    },
];

/// A server that answered with its model list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedServer {
    pub preset: String,
    pub label: String,
    pub base_url: String,
    pub models: Vec<String>,
}

#[derive(Deserialize)]
struct ModelList {
    data: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    id: String,
}

fn base_url(port: u16) -> String {
    format!("http://localhost:{port}/v1")
}

/// Asks one server for its models. `None` if nothing answers, it answers with an error (a
/// server still loading its model does this), or the reply isn't an OpenAI model list.
async fn probe(client: &reqwest::Client, candidate: Candidate) -> Option<DetectedServer> {
    let base = base_url(candidate.port);
    let response = client
        .get(format!("{base}/models"))
        .timeout(PROBE_TIMEOUT)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let text = response.text().await.ok()?;
    let list: ModelList = serde_json::from_str(&text).ok()?;
    let mut models: Vec<String> = list.data.into_iter().map(|m| m.id).collect();
    models.truncate(MAX_MODELS);
    Some(DetectedServer {
        preset: candidate.preset.into(),
        label: candidate.label.into(),
        base_url: base,
        models,
    })
}

/// Probes every candidate at once and returns the ones that answered, in list order.
pub async fn detect(client: &reqwest::Client) -> Vec<DetectedServer> {
    join_all(CANDIDATES.iter().map(|c| probe(client, *c)))
        .await
        .into_iter()
        .flatten()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A server that answers one request on a free port with `status` and `body`. Returns the port.
    fn fake_server(status: u16, body: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 2048];
                let _ = stream.read(&mut buf);
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        port
    }

    fn candidate(port: u16) -> Candidate {
        Candidate {
            preset: "generic",
            label: "Test server",
            port,
        }
    }

    #[tokio::test]
    async fn reads_the_models_a_server_lists() {
        let port = fake_server(200, r#"{"object":"list","data":[{"id":"a"},{"id":"b"}]}"#);
        let found = probe(&reqwest::Client::new(), candidate(port))
            .await
            .unwrap();
        assert_eq!(found.models, vec!["a", "b"]);
        assert_eq!(found.base_url, format!("http://localhost:{port}/v1"));
        assert_eq!(found.preset, "generic");
    }

    #[tokio::test]
    async fn reports_a_running_server_with_no_models() {
        let port = fake_server(200, r#"{"data":[]}"#);
        let found = probe(&reqwest::Client::new(), candidate(port))
            .await
            .unwrap();
        assert!(found.models.is_empty());
    }

    #[tokio::test]
    async fn skips_a_server_that_is_still_loading() {
        let port = fake_server(503, r#"{"error":{"message":"Loading model"}}"#);
        assert!(probe(&reqwest::Client::new(), candidate(port))
            .await
            .is_none());
    }

    #[tokio::test]
    async fn skips_something_that_isnt_a_model_server() {
        let port = fake_server(200, "<html>hello</html>");
        assert!(probe(&reqwest::Client::new(), candidate(port))
            .await
            .is_none());
    }

    #[tokio::test]
    async fn skips_a_port_nothing_listens_on() {
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        assert!(probe(&reqwest::Client::new(), candidate(port))
            .await
            .is_none());
    }
}
