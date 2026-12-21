---
locale: zh-CN
---
# Command Code 会话 ID

为经过 Command Code 渠道的请求自动添加必需的 `CommandCode-Session-Id` 请求头。

Command Code 的 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages 接口要求同一对话使用稳定的会话 ID。本插件属于请求处理插件，在 `outbound` 阶段从请求中推导并注入该头，不修改请求体，也不改变网关计费。

## 渠道设置

1. 在插件市场安装本插件，或在 New API 插件管理上传 `plugin.js`，然后启用。
2. 打开「请求处理」，添加 **Command Code 会话 ID** 实例并启用。
3. 把实例绑定到 Command Code 渠道。模型列表留空表示对渠道上的所有模型生效。
4. 关闭请求体透传。插件运行在 `outbound` 阶段，而 New API 在开启请求体透传时会跳过该阶段。请检查全局模型设置、渠道快捷选项和命中路由三处。

渠道使用普通的 OpenAI 兼容或 Anthropic 兼容渠道即可：

- Base URL：`https://api.commandcode.ai/provider`
- 密钥：Command Code Studio 中的 Provider API Key
- 模型：你希望在该渠道上提供使用的模型

New API 会在 OpenAI 兼容渠道后拼接 `/v1/chat/completions` 或 `/v1/responses`，在 Anthropic 兼容渠道后拼接 `/v1/messages`。

### 保留客户端自己的会话 ID

插件读不到客户端原始请求头。如果客户端已经发送会话头，可以在渠道的请求头覆盖中把它映射为 `CommandCode-Session-Id`。渠道覆盖在插件之后执行：客户端头存在时以客户端值为准，不存在时 New API 会跳过这条覆盖，插件推导的值继续生效。

| 客户端 | 渠道请求头覆盖 |
| --- | --- |
| Claude Code | `{"CommandCode-Session-Id":"{client_header:X-Claude-Code-Session-Id}"}` |
| Codex | `{"CommandCode-Session-Id":"{client_header:session-id}"}` |
| OpenCode、Kilo Code、ZCode、Crush | `{"CommandCode-Session-Id":"{client_header:x-session-id}"}` |
| DeepSeek Harness | `{"CommandCode-Session-Id":"{client_header:x-deepseek-harness-session-id}"}` |
| Pi、OpenClaw、MiMo Code | `{"CommandCode-Session-Id":"{client_header:x-session-affinity}"}` |
| Goose | `{"CommandCode-Session-Id":"{client_header:agent-session-id}"}` |

不要把 `CommandCode-Session-Id` 配成固定值，否则所有对话会共用同一个会话。

## 模型与接口

插件不声明模型列表，对绑定渠道上路由的所有模型生效。

| 网关接口 | 请求格式 |
| --- | --- |
| `POST /v1/chat/completions` | OpenAI Chat Completions |
| `POST /v1/responses` | OpenAI Responses |
| `POST /v1/messages` | Anthropic Messages |

插件面向 Command Code 渠道上的这些 JSON 聊天接口。插件不按路径或模型过滤，因此只应绑定到需要该请求头的 Command Code 渠道。

## 计费

本插件没有用量字段、价格表或可计费数量。它只添加请求头，不改变 token 计数、额度预扣、结算或模型价格。Command Code 模型的价格或倍率仍按 New API 的常规方式配置。

| 用量字段 | 单位 | 计费对象 |
| --- | --- | --- |
| 无 | 无 | 插件不产生可计费用量，网关计费不变。 |

## 示例

```bash
curl https://gateway.example.com/v1/chat/completions \
  -H "Authorization: Bearer sk-..." \
  -H "Content-Type: application/json" \
  -d '{"model": "deepseek-v4.1-flash", "messages": [{"role": "user", "content": "你好"}]}'
```

网关会在转发给 Command Code 之前添加 `CommandCode-Session-Id`。

## 限制

- 插件不持久化会话状态。只有请求中包含稳定的首条用户消息或显式会话标识时，才能推导出稳定 ID。
- 同一用户、同一令牌、同一分组下的两个不同对话，如果首条用户消息相同，且没有显式会话字段或 `prompt_cache_key`，可能得到相同 ID。客户端有真实会话 ID 时，优先使用上面的请求头映射。
- 如果客户端只发送当前一轮消息，且没有稳定会话标识，首条用户消息每轮都会变化，推导出的 ID 也会变化。
- 如果 `prompt_cache_key` 是整个项目共用的固定值，会把不同对话合并。只有确认它按对话唯一且稳定时才应保留。
- 仅图片的首条消息可能发生碰撞，因为 New API 会在插件运行前把内联媒体替换为 `[media:N]` 占位符。
- 请求体透传必须保持关闭，否则插件不会运行。
- 插件需要支持请求处理钩子的 New API 版本。参考请求处理插件要求 `v1.0.0-rc.50` 或更高版本。

## 参考

- [Command Code Provider API](https://commandcode.ai/docs/provider)
- [New API 插件 API v1](https://github.com/QuantumNous/new-api/blob/main/pluginkit/v1.md)
- [OpenCode Session Injector 参考实现](https://github.com/hucanye/newapi-session-plugins/tree/374d03dcf4f12332e6f4ebed4fd78a86b12f519d/plugins/hucanye_opencode-session)
