---
translations:
  zh-CN: README.zh-CN.md
---
# Command Code Session ID

Adds the required `CommandCode-Session-Id` request header to requests sent through a Command Code channel.

Command Code requires one stable session ID per conversation on its OpenAI Chat Completions, OpenAI Responses and Anthropic Messages endpoints. This request-processing plugin derives that ID from the request and injects it at the outbound stage, without changing the request body or the gateway's billing.

## Channel setup

1. Install the plugin from the marketplace or upload `plugin.js` in the New API plugin manager, then enable it.
2. Open Request processing, add an instance of **Command Code Session ID** and enable it.
3. Bind that instance to the Command Code channel. Leave the model list empty so the instance applies to every model on the channel.
4. Turn off request body passthrough. The plugin runs at the `outbound` stage, which New API skips when body passthrough is enabled. Check all three places: the global model setting, the channel shortcut and the matched route setting.

Use an ordinary OpenAI-compatible or Anthropic-compatible channel:

- Base URL: `https://api.commandcode.ai/provider`
- API key: a Command Code Provider API key from Command Code Studio
- Models: the models you want to expose through this channel

New API appends `/v1/chat/completions` or `/v1/responses` to an OpenAI-compatible channel and `/v1/messages` to an Anthropic-compatible channel.

### Keeping a client's own session ID

The plugin cannot read the client's original request headers. If the client already sends a session header, map it to `CommandCode-Session-Id` in the channel's request header override. The channel override runs after the plugin, so the client value wins when it is present; when it is absent, New API skips the override and the plugin value remains.

| Client | Channel header override |
| --- | --- |
| Claude Code | `{"CommandCode-Session-Id":"{client_header:X-Claude-Code-Session-Id}"}` |
| Codex | `{"CommandCode-Session-Id":"{client_header:session-id}"}` |
| OpenCode, Kilo Code, ZCode, Crush | `{"CommandCode-Session-Id":"{client_header:x-session-id}"}` |
| DeepSeek Harness | `{"CommandCode-Session-Id":"{client_header:x-deepseek-harness-session-id}"}` |
| Pi, OpenClaw, MiMo Code | `{"CommandCode-Session-Id":"{client_header:x-session-affinity}"}` |
| Goose | `{"CommandCode-Session-Id":"{client_header:agent-session-id}"}` |

Do not set `CommandCode-Session-Id` to a fixed value. A fixed value makes every conversation share one session.

## Models and endpoints

The plugin declares no model list. It applies to every model routed through the channel it is bound to.

| Gateway endpoint | Request shape |
| --- | --- |
| `POST /v1/chat/completions` | OpenAI Chat Completions |
| `POST /v1/responses` | OpenAI Responses |
| `POST /v1/messages` | Anthropic Messages |

The plugin is intended for these JSON chat endpoints on Command Code channels. It does not filter by path or model, so bind it only to the Command Code channel that should receive the header.

## Billing

This plugin has no usage fields, no price table and no billable quantities. It adds a request header only; it does not change token counting, quota reservation, settlement or model prices. Configure Command Code model prices or ratios in New API as usual.

| Usage field | Unit | Charged for |
| --- | --- | --- |
| None | None | The plugin adds no billable usage; gateway billing is unchanged. |

## Example

```bash
curl https://gateway.example.com/v1/chat/completions \
  -H "Authorization: Bearer sk-..." \
  -H "Content-Type: application/json" \
  -d '{"model": "deepseek-v4.1-flash", "messages": [{"role": "user", "content": "Hello"}]}'
```

The gateway adds `CommandCode-Session-Id` before forwarding the request to Command Code.

## Limits

- The plugin does not persist session state. It derives a stable ID when the request contains a stable first user message or an explicit conversation identifier.
- Two different conversations can receive the same ID when they use the same user, token and group, have the same first user message, and provide no explicit session field or `prompt_cache_key`. Use the client header mapping when the client has a real conversation ID.
- If a client sends only the current turn and no stable conversation identifier, the first user message changes on every turn and the derived ID changes too.
- A `prompt_cache_key` that is fixed for a whole project can merge different conversations. Keep it only when it is unique and stable per conversation.
- Image-only first messages can collide because New API replaces inline media with `[media:N]` placeholders before the plugin runs.
- Request body passthrough must stay off, or the plugin will not run.
- The plugin needs a New API version with request-processing hooks. The reference request-processing plugins require `v1.0.0-rc.50` or later.

## References

- [Command Code Provider API](https://commandcode.ai/docs/provider)
- [New API plugin API v1](https://github.com/QuantumNous/new-api/blob/main/pluginkit/v1.md)
- [OpenCode Session Injector reference](https://github.com/hucanye/newapi-session-plugins/tree/374d03dcf4f12332e6f4ebed4fd78a86b12f519d/plugins/hucanye_opencode-session)
