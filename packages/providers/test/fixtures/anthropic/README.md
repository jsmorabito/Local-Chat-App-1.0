# Anthropic stream fixtures

**These are hand-written, not captured from the live API**, because no API key is available to the
automated loop (build plan, Human checkpoint B). They follow the Messages API streaming format:
`event:`/`data:` pairs, `ping`, `signature_delta`, `input_json_delta`, server-side
refusal-fallback blocks, `stop_reason: "refusal"`, and a mid-stream `error` event.

| File | What it covers |
| --- | --- |
| `text.sse` | Text deltas, a `ping`, a 4-byte emoji, cache read/write usage. |
| `thinking-tools.sse` | A signed thinking block (empty text, as with `display: "omitted"`), text, a tool call with streamed JSON, a tool call with no input. |
| `fallback.sse` | A mid-stream refusal fallback: partial text and a tool call, then a `fallback` block, then the fallback model's text and tool call. |
| `refusal.sse` | A refusal before any output. |
| `error-midstream.sse` | An `overloaded_error` event after partial text. |
| `truncated-tool.sse` | Tool input cut off by `max_tokens` (invalid JSON). |
| `models.json` | `GET /v1/models`, with and without context-window fields. |
