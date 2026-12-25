---
description: Shows how many image tokens fewer-pixels saved, day by day.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/saved/saved.js" *)
---

Show this report to the user exactly as it is. Add nothing.

!`node "${CLAUDE_PLUGIN_ROOT}/skills/saved/saved.js" "${CLAUDE_PLUGIN_DATA}"`
