# Gemini stream fixtures

**These are hand-written, not captured from the live API** (no API key is available to the automated
loop). They follow the `streamGenerateContent?alt=sse` format: `data:` chunks separated by CRLF
blank lines, `candidates[].content.parts`, `finishReason`, `usageMetadata`, `promptFeedback`.

| File | What it covers |
| --- | --- |
| `text.sse` | Text parts, a 4-byte emoji, an empty final part, usage with thought and cached tokens. |
| `tools.sse` | A thought-summary part (`thought: true`, not shown as text), a function call with `id` and `thoughtSignature`, a function call without `id`, and `finishReason: STOP` with calls. |
| `safety.sse` | Partial text, then `finishReason: SAFETY`. |
| `blocked.sse` | A prompt blocked by `promptFeedback.blockReason`, with no candidates. |
| `models-page*.json` | A paginated `GET /models` response, including a model without `generateContent`. |

**To verify live:** tool declarations use `parametersJsonSchema` (full JSON Schema), and
`functionResponse` carries the call `id`.
