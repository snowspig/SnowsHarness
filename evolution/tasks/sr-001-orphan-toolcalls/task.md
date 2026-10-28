# Orphan tool_calls crash upstream on /v1/chat/completions

## Symptom
A client sends a chat-completions request whose message list contains an
assistant message with `tool_calls` but no following `role: "tool"` messages
responding to those tool_call_ids (e.g. the tool result was dropped, or the
conversation was truncated). The endpoint forwards the request body to the
upstream OpenAI-compatible provider as-is, and the provider rejects it:

    400 'An assistant message with "tool_calls" must be followed by tool
    messages responding to each tool_call_id'

The Anthropic-to-OpenAI conversion path already sanitizes this class of
payload; the OpenAI-native passthrough path does not.

## Expected behavior
The OpenAI-native endpoint sanitizes orphan tool_calls out of the request
before forwarding upstream, the same way the conversion path does. Requests
whose tool_calls are all properly answered must pass through unchanged.

## Domain facts
- The server proxies two protocols: an Anthropic-messages endpoint (converts
  to OpenAI upstream) and an OpenAI-native chat-completions endpoint
  (same-protocol passthrough).
- "Orphan" = an assistant `tool_calls` block with no matching subsequent
  `role: "tool"` response in the same message list.
