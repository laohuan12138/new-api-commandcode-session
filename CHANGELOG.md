---
changelogVersion: 1
plugin: "commandcode-session"
version: "1.0.0"
locale: "en"
translations:
  zh-CN: CHANGELOG.zh-CN.md
---
# Changelog

## [1.0.0]

### Added

- Inject `CommandCode-Session-Id` for requests sent through Command Code channels.
- Derive a stable session ID from a host session, an earlier plugin header, an explicit conversation ID, `prompt_cache_key` or the first user message.
- Preserve an existing valid `CommandCode-Session-Id` and replace an invalid value.
