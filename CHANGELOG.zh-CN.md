---
changelogVersion: 1
plugin: "commandcode-session"
version: "1.0.0"
locale: "zh-CN"
---
# Changelog

## [1.0.0]

### Added

- 为发往 Command Code 渠道的请求注入 `CommandCode-Session-Id`。
- 从宿主会话、前序插件头、显式会话 ID、`prompt_cache_key` 或首条用户消息推导稳定会话 ID。
- 保留已有的有效 `CommandCode-Session-Id`，并替换无效值。
