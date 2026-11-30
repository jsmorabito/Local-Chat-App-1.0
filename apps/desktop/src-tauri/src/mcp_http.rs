//! The HTTP client rmcp talks to a streamable-HTTP MCP server through, wrapped so the app keeps
//! the last thing that went wrong. When rmcp's connection worker hits an error (the server
//! refused a request, or answered with something it couldn't read), it quits and only logs why;
//! the app is left with "Transport channel closed". With this, the app can say what the server
//! actually answered.

use futures_util::stream::BoxStream;
use http::{HeaderName, HeaderValue};
use rmcp::model::ClientJsonRpcMessage;
use rmcp::transport::streamable_http_client::{
    SseError, StreamableHttpClient, StreamableHttpError, StreamableHttpPostResponse,
};
use sse_stream::Sse;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Recording<C> {
    inner: C,
    last: Arc<Mutex<Option<String>>>,
}

impl<C> Recording<C> {
    pub fn new(inner: C) -> Self {
        Self {
            inner,
            last: Arc::new(Mutex::new(None)),
        }
    }

    /// A handle that reads the last error after the client has been given away.
    pub fn last_error(&self) -> Arc<Mutex<Option<String>>> {
        self.last.clone()
    }

    /// Keeps the error of the latest message only: once a later one gets through, an earlier
    /// failure isn't why connecting failed, and rmcp's own error is shown instead.
    fn keep<T, E: std::fmt::Display>(&self, what: &str, result: Result<T, E>) -> Result<T, E> {
        if let Ok(mut last) = self.last.lock() {
            *last = result.as_ref().err().map(|e| format!("{what}: {e}"));
        }
        result
    }
}

/// What a message was, in words, for the error ("the initialize request").
fn describe(message: &ClientJsonRpcMessage) -> String {
    let method = serde_json::to_value(message)
        .ok()
        .and_then(|v| v.get("method").and_then(|m| m.as_str()).map(str::to_string));
    match (message, method) {
        (ClientJsonRpcMessage::Request(_), Some(m)) => format!("the {m} request"),
        (ClientJsonRpcMessage::Notification(_), Some(m)) => format!("the {m} notification"),
        (ClientJsonRpcMessage::Error(_), _) => "an error reply".into(),
        _ => "a message".into(),
    }
}

impl<C: StreamableHttpClient + Sync> StreamableHttpClient for Recording<C> {
    type Error = C::Error;

    async fn post_message(
        &self,
        uri: Arc<str>,
        message: ClientJsonRpcMessage,
        session_id: Option<Arc<str>>,
        auth_header: Option<String>,
        custom_headers: HashMap<HeaderName, HeaderValue>,
    ) -> Result<StreamableHttpPostResponse, StreamableHttpError<Self::Error>> {
        let what = describe(&message);
        let result = self
            .inner
            .post_message(uri, message, session_id, auth_header, custom_headers)
            .await;
        self.keep(&what, result)
    }

    async fn post_message_with_max_sse_event_size(
        &self,
        uri: Arc<str>,
        message: ClientJsonRpcMessage,
        session_id: Option<Arc<str>>,
        auth_header: Option<String>,
        custom_headers: HashMap<HeaderName, HeaderValue>,
        max_sse_event_size: usize,
    ) -> Result<StreamableHttpPostResponse, StreamableHttpError<Self::Error>> {
        let what = describe(&message);
        let result = self
            .inner
            .post_message_with_max_sse_event_size(
                uri,
                message,
                session_id,
                auth_header,
                custom_headers,
                max_sse_event_size,
            )
            .await;
        self.keep(&what, result)
    }

    async fn delete_session(
        &self,
        uri: Arc<str>,
        session_id: Arc<str>,
        auth_header: Option<String>,
        custom_headers: HashMap<HeaderName, HeaderValue>,
    ) -> Result<(), StreamableHttpError<Self::Error>> {
        // Closing a session isn't part of connecting; its errors aren't worth reporting.
        self.inner
            .delete_session(uri, session_id, auth_header, custom_headers)
            .await
    }

    async fn get_stream(
        &self,
        uri: Arc<str>,
        session_id: Option<Arc<str>>,
        last_event_id: Option<String>,
        auth_header: Option<String>,
        custom_headers: HashMap<HeaderName, HeaderValue>,
    ) -> Result<BoxStream<'static, Result<Sse, SseError>>, StreamableHttpError<Self::Error>> {
        // A server without a server-sent event stream is normal, so these aren't recorded.
        self.inner
            .get_stream(uri, session_id, last_event_id, auth_header, custom_headers)
            .await
    }

    async fn get_stream_with_max_sse_event_size(
        &self,
        uri: Arc<str>,
        session_id: Option<Arc<str>>,
        last_event_id: Option<String>,
        auth_header: Option<String>,
        custom_headers: HashMap<HeaderName, HeaderValue>,
        max_sse_event_size: usize,
    ) -> Result<BoxStream<'static, Result<Sse, SseError>>, StreamableHttpError<Self::Error>> {
        self.inner
            .get_stream_with_max_sse_event_size(
                uri,
                session_id,
                last_event_id,
                auth_header,
                custom_headers,
                max_sse_event_size,
            )
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_latest_messages_error() {
        let client = Recording::new(());
        let last = client.last_error();
        let _ = client.keep("the ping request", Err::<(), _>("HTTP 400"));
        assert_eq!(
            last.lock().unwrap().as_deref(),
            Some("the ping request: HTTP 400")
        );
        let _ = client.keep("the tools/list request", Ok::<(), &str>(()));
        assert_eq!(*last.lock().unwrap(), None);
    }
}
