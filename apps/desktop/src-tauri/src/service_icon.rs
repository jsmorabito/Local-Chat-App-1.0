//! The icon of a service on the Connect card: the favicon of the service's own site, fetched
//! straight from it. No third-party icon service is asked, so none learns which services you
//! connect, and nothing is stored: the card gets the image as a data URL.

use base64::Engine;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(4);
/// A page is only read for its `<link>` tags, so a long one is cut off.
const MAX_PAGE_BYTES: usize = 300_000;
const MAX_ICON_BYTES: usize = 512_000;

/// Where to look for an icon: the site's own address, with any path dropped.
fn origin(url: &str) -> Option<reqwest::Url> {
    let mut u = reqwest::Url::parse(url).ok()?;
    if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none() {
        return None;
    }
    u.set_path("");
    u.set_query(None);
    u.set_fragment(None);
    Some(u)
}

/// The parent site of a host like `mcp.linear.app` (`linear.app`), if it has one worth trying.
fn parent(url: &reqwest::Url) -> Option<reqwest::Url> {
    let host = url.host_str()?;
    if host.parse::<std::net::IpAddr>().is_ok() {
        return None;
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 3 {
        return None;
    }
    let mut up = url.clone();
    up.set_host(Some(&labels[1..].join("."))).ok()?;
    Some(up)
}

/// The value of an attribute in a tag's text (`href="/a.png"`), quoted either way or bare.
fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(at) = lower[from..].find(name) {
        let start = from + at;
        let before = lower[..start].chars().last();
        let rest = tag[start + name.len()..].trim_start();
        from = start + name.len();
        if !before.is_some_and(|c| c.is_whitespace() || c == '"' || c == '\'') {
            continue;
        }
        let Some(rest) = rest.strip_prefix('=') else {
            continue;
        };
        let rest = rest.trim_start();
        let value = match rest.chars().next()? {
            q @ ('"' | '\'') => rest[1..].split(q).next()?,
            _ => rest.split(|c: char| c.is_whitespace() || c == '>').next()?,
        };
        return Some(value.trim().to_string());
    }
    None
}

/// The icon a page names in its `<link>` tags: a touch icon (larger) first, then a plain one.
pub fn pick_icon(html: &str, base: &reqwest::Url) -> Option<reqwest::Url> {
    let lower = html.to_ascii_lowercase();
    let mut best: Option<(u8, reqwest::Url)> = None;
    let mut from = 0;
    while let Some(at) = lower[from..].find("<link") {
        let start = from + at;
        let end = lower[start..].find('>').map_or(lower.len(), |e| start + e);
        from = end.max(start + 5);
        let tag = &html[start..end];
        let rel = attribute(tag, "rel")
            .unwrap_or_default()
            .to_ascii_lowercase();
        let rank = if rel.contains("apple-touch-icon") {
            2
        } else if rel.split_whitespace().any(|r| r == "icon") {
            1
        } else {
            continue;
        };
        let Some(url) = attribute(tag, "href").and_then(|h| base.join(&h).ok()) else {
            continue;
        };
        if !matches!(url.scheme(), "http" | "https") {
            continue;
        }
        if best.as_ref().is_none_or(|(r, _)| rank > *r) {
            best = Some((rank, url));
        }
    }
    best.map(|(_, u)| u)
}

async fn get(client: &reqwest::Client, url: reqwest::Url, cap: usize) -> Option<(String, Vec<u8>)> {
    let mut response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let kind = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        body.extend_from_slice(&chunk);
        if body.len() > cap {
            return None;
        }
    }
    Some((kind, body))
}

/// An image's type from its content type, or its first bytes when the site says something else.
fn image_type(kind: &str, body: &[u8]) -> Option<&'static str> {
    match kind {
        "image/png" => return Some("image/png"),
        "image/svg+xml" => return Some("image/svg+xml"),
        "image/jpeg" => return Some("image/jpeg"),
        "image/gif" => return Some("image/gif"),
        "image/webp" => return Some("image/webp"),
        "image/x-icon" | "image/vnd.microsoft.icon" => return Some("image/x-icon"),
        _ => {}
    }
    if body.starts_with(b"\x89PNG") {
        Some("image/png")
    } else if body.starts_with(&[0, 0, 1, 0]) {
        Some("image/x-icon")
    } else if body.starts_with(b"\xff\xd8") {
        Some("image/jpeg")
    } else {
        None
    }
}

async fn icon_of(client: &reqwest::Client, site: &reqwest::Url) -> Option<String> {
    let mut candidates = Vec::new();
    if let Some((_, page)) = get(client, site.clone(), MAX_PAGE_BYTES).await {
        let html = String::from_utf8_lossy(&page);
        candidates.extend(pick_icon(&html, site));
    }
    candidates.push(site.join("/favicon.ico").ok()?);
    for url in candidates {
        let Some((kind, body)) = get(client, url, MAX_ICON_BYTES).await else {
            continue;
        };
        let Some(mime) = image_type(&kind, &body) else {
            continue;
        };
        if body.is_empty() {
            continue;
        }
        let data = base64::engine::general_purpose::STANDARD.encode(&body);
        return Some(format!("data:{mime};base64,{data}"));
    }
    None
}

/// The favicon of the site behind `url`, as a data URL; `None` if it has none or can't be reached.
pub async fn service_icon(url: &str) -> Option<String> {
    let site = origin(url)?;
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(3))
        .build()
        .ok()?;
    if let Some(icon) = icon_of(&client, &site).await {
        return Some(icon);
    }
    // `mcp.linear.app` has no page of its own; its parent site does.
    icon_of(&client, &parent(&site)?).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn base() -> reqwest::Url {
        reqwest::Url::parse("https://tasks.example.com/app/").unwrap()
    }

    #[test]
    fn the_origin_drops_the_path_and_refuses_other_schemes() {
        assert_eq!(
            origin("https://tasks.example.com/mcp?x=1")
                .unwrap()
                .as_str(),
            "https://tasks.example.com/"
        );
        assert!(origin("file:///etc/passwd").is_none());
        assert!(origin("not a url").is_none());
    }

    #[test]
    fn a_subdomain_falls_back_to_its_parent_site() {
        let up = parent(&reqwest::Url::parse("https://mcp.linear.app/").unwrap()).unwrap();
        assert_eq!(up.as_str(), "https://linear.app/");
        assert!(parent(&reqwest::Url::parse("https://linear.app/").unwrap()).is_none());
        assert!(parent(&reqwest::Url::parse("http://127.0.0.1:3000/").unwrap()).is_none());
    }

    #[test]
    fn the_page_names_its_icon_and_a_touch_icon_wins() {
        let html = r#"<html><head>
            <link rel="stylesheet" href="/a.css">
            <link rel="icon" href="/small.png">
            <LINK REL='apple-touch-icon' HREF='/touch.png'>
        </head>"#;
        assert_eq!(
            pick_icon(html, &base()).unwrap().as_str(),
            "https://tasks.example.com/touch.png"
        );
        let plain = r#"<link href=icon.svg rel="shortcut icon">"#;
        assert_eq!(
            pick_icon(plain, &base()).unwrap().as_str(),
            "https://tasks.example.com/app/icon.svg"
        );
        assert!(pick_icon("<link rel=\"stylesheet\" href=\"/a.css\">", &base()).is_none());
        assert!(pick_icon(r#"<link rel="icon" href="javascript:alert(1)">"#, &base()).is_none());
    }

    #[test]
    fn only_images_are_taken() {
        assert_eq!(image_type("image/png", b""), Some("image/png"));
        assert_eq!(
            image_type("application/octet-stream", b"\x89PNG..."),
            Some("image/png")
        );
        assert_eq!(image_type("text/html", b"<html>"), None);
    }

    /// A site on loopback: a page that names `/logo.png`, the image, and nothing else.
    async fn site() -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = listener.accept().await else {
                    return;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let (kind, body): (&str, Vec<u8>) = if req.starts_with("GET /logo.png") {
                        ("image/png", b"\x89PNG-fake".to_vec())
                    } else if req.starts_with("GET / ") {
                        (
                            "text/html",
                            br#"<link rel="icon" href="/logo.png">"#.to_vec(),
                        )
                    } else {
                        ("text/plain", b"nope".to_vec())
                    };
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = s.write_all(head.as_bytes()).await;
                    let _ = s.write_all(&body).await;
                });
            }
        });
        port
    }

    #[tokio::test]
    async fn the_icon_comes_back_as_a_data_url() {
        let port = site().await;
        let icon = service_icon(&format!("http://127.0.0.1:{port}/mcp"))
            .await
            .unwrap();
        assert!(icon.starts_with("data:image/png;base64,"), "{icon}");
    }

    #[tokio::test]
    async fn a_site_without_an_icon_gives_none() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        assert!(service_icon(&format!("http://127.0.0.1:{port}/"))
            .await
            .is_none());
    }
}
