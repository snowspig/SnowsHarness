# Output-size-warning hook never fires

## Symptom
`hooks/output-size-warning.js` is a PostToolUse hook that must warn when a
tool output is excessively large by printing "=== OUTPUT SIZE WARNING ==="
to stderr. It never fires: even for very large outputs, stderr stays empty
and the hook exits 0.

## Contract (Claude Code hook protocol)
- Claude Code sends the hook its input as JSON on stdin and expects exit 0.
- For PostToolUse, the tool output is in the stdin field `tool_response`.
- `tool_response` arrives in one of two shapes:
  - a plain string, or
  - `{ "content": [ { "type": "text", "text": "..." }, ... ] }` blocks
- Warning thresholds: > 10000 chars or > 200 lines. Small or missing
  outputs must stay completely silent.

## Domain facts
- The hook is registered in settings.template.json under PostToolUse for
  Read/Grep/Bash/Glob tools.
- stdin JSON also carries `tool_name` and `tool_input`.
