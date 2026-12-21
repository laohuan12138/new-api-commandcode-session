// Command Code Session ID — New API request-processing plugin (apiVersion 1)
//
// Command Code's Provider API requires CommandCode-Session-Id on
// /v1/chat/completions, /v1/responses and /v1/messages. The value must stay
// the same for every request in a conversation and be printable ASCII up to
// 256 characters. This plugin injects that header at the outbound stage.
//
// Session ID priority:
//   1. CommandCode-Session-Id already set by an earlier plugin instance
//   2. ctx.session.id, when the host provides it
//   3. a compatible session header set by an earlier plugin instance
//   4. an explicit conversation/session ID in the request body
//   5. prompt_cache_key in the request body
//   6. hash of the first user message
//   7. hash of the user/token context
//
// The plugin cannot read the client's original request headers. If a client
// already sends a native session header (for example Claude Code's
// X-Claude-Code-Session-Id), use a channel header override to copy it into
// CommandCode-Session-Id. Channel overrides run after outbound hooks and win.
// When that client header is absent, New API skips the override and the value
// injected here remains.
//
// New API skips outbound hooks when request-body passthrough is enabled. Keep
// body passthrough off on the channel, its route, and the global model setting.
//
// Install: Plugin Manager -> Upload -> paste plugin.js -> enable -> Request
// Processing -> add an instance -> bind it to the Command Code channel(s).

export const meta = {
  apiVersion: 1,
  key: "laohuan12138_commandcode",
  name: { en: "Command Code Session ID", zh: "Command Code 会话 ID" },
  version: "1.0.1",
  author: { name: "laohuan12138", url: "https://github.com/laohuan12138" },
  description: {
    en: "Inject CommandCode-Session-Id for Command Code channels",
    zh: "为 Command Code 渠道自动注入 CommandCode-Session-Id 请求头",
  },
};

const SESSION_HEADER = "CommandCode-Session-Id";
const MAX_SESSION_ID_LENGTH = 256;

// Command Code accepts the first seven names below when CommandCode-Session-Id
// is absent. x-opencode-session and x-conversation-id are not in its accepted
// table; they are checked only to reuse a value set by an earlier plugin.
const COMPATIBLE_SESSION_HEADERS = [
  "X-Claude-Code-Session-Id",
  "session-id",
  "session_id",
  "x-session-affinity",
  "x-deepseek-harness-session-id",
  "agent-session-id",
  "x-session-id",
  "x-opencode-session",
  "x-conversation-id",
];

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidSessionId(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_SESSION_ID_LENGTH &&
    /^[\x20-\x7E]+$/.test(value)
  );
}

function sessionValue(value) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).trim();
  return isValidSessionId(text) ? text : "";
}

function getHeader(headers, name) {
  if (!isObject(headers)) return "";
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted && typeof headers[key] === "string") {
      return headers[key];
    }
  }
  return "";
}

function stableUuid(hex32) {
  return (
    hex32.slice(0, 8) +
    "-" +
    hex32.slice(8, 12) +
    "-4" +
    hex32.slice(13, 16) +
    "-a" +
    hex32.slice(17, 20) +
    "-" +
    hex32.slice(20, 32)
  );
}

// Only used when the host utility is unavailable. This is an ID generator,
// not a security primitive.
function fallbackHash32(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ code, 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ code, 0x27d4eb2f) >>> 0;
  }
  return [h1, h2, h3, h4].map((value) => value.toString(16).padStart(8, "0")).join("");
}

function sha256Hex(text) {
  try {
    if (typeof utils !== "undefined" && utils && typeof utils.sha256 === "function") {
      const digest = utils.sha256(text, "hex");
      if (typeof digest === "string" && /^[0-9a-f]{64}$/i.test(digest)) {
        return digest.toLowerCase();
      }
    }
  } catch (_) {}
  return fallbackHash32(text);
}

function contextSeed(ctx, body) {
  const parts = [];
  if (ctx && ctx.user && ctx.user.id != null) parts.push("user:" + ctx.user.id);
  if (ctx && ctx.token && ctx.token.id != null) parts.push("token:" + ctx.token.id);
  if (ctx && ctx.group) parts.push("group:" + ctx.group);

  const candidates = [
    body && body.user,
    body && body.metadata && body.metadata.user_id,
    body && body.metadata && body.metadata.userId,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" || typeof candidate === "number") {
      const value = String(candidate).trim();
      if (value) {
        parts.push("body_user:" + value);
        break;
      }
    }
  }

  if (parts.length === 0) parts.push("anonymous");
  return parts.join("|");
}

function hashedId(ctx, body, seed) {
  const digest = sha256Hex(
    "commandcode-session-v1|" + seed + "|" + contextSeed(ctx, body),
  );
  return stableUuid(digest.slice(0, 32));
}

function textOfContent(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      if (typeof part === "string") {
        parts.push(part);
        continue;
      }
      if (!part || typeof part !== "object") continue;
      if (typeof part.text === "string") {
        parts.push(part.text);
      } else if (part.type === "tool_result" && typeof part.content === "string") {
        parts.push(part.content);
      }
    }
    return parts.join("\n").trim();
  }
  if (content && typeof content === "object" && typeof content.text === "string") {
    return content.text.trim();
  }
  return "";
}

function contentFingerprint(content) {
  try {
    const encoded = JSON.stringify(content);
    return encoded ? encoded.slice(0, 8192) : "";
  } catch (_) {
    return "";
  }
}

function firstUserSeed(body) {
  if (!isObject(body)) return "";

  if (Array.isArray(body.messages)) {
    for (const message of body.messages) {
      if (!isObject(message) || String(message.role || "").toLowerCase() !== "user") continue;
      const text = textOfContent(message.content);
      if (text) return "message:" + text;
      const fingerprint = contentFingerprint(message.content);
      if (fingerprint) return "content:" + fingerprint;
    }
  }

  if (typeof body.input === "string") {
    const text = body.input.trim();
    if (text) return "message:" + text;
  } else if (Array.isArray(body.input)) {
    for (const item of body.input) {
      if (!isObject(item) || String(item.role || "").toLowerCase() !== "user") continue;
      const text = textOfContent(item.content);
      if (text) return "message:" + text;
      const fingerprint = contentFingerprint(item.content);
      if (fingerprint) return "content:" + fingerprint;
    }
    for (const item of body.input) {
      if (
        isObject(item) &&
        typeof item.text === "string" &&
        (item.type === "input_text" || item.type === "text")
      ) {
        const text = item.text.trim();
        if (text) return "message:" + text;
      }
    }
  }

  return "";
}

function explicitBodySeed(body) {
  if (!isObject(body)) return "";

  function seedFrom(value) {
    if (isObject(value)) return sessionValue(value.id);
    return sessionValue(value);
  }

  const direct = [
    body.conversation,
    body.conversation_id,
    body.conversationId,
    body.session_id,
    body.sessionId,
    body.session,
    body.thread_id,
    body.threadId,
  ];
  for (const value of direct) {
    const id = seedFrom(value);
    if (id) return "id:" + id;
  }

  for (const container of [body.metadata, body.client_metadata, body.extra_body]) {
    if (!isObject(container)) continue;
    const values = [
      container.session_id,
      container.sessionId,
      container.session,
      container.conversation_id,
      container.conversationId,
      container.conversation,
      container.thread_id,
      container.threadId,
    ];
    for (const value of values) {
      const id = seedFrom(value);
      if (id) return "id:" + id;
    }
  }

  return "";
}

function promptCacheSeed(body) {
  if (!isObject(body)) return "";
  const candidates = [
    body.prompt_cache_key,
    body.promptCacheKey,
    isObject(body.metadata) && body.metadata.prompt_cache_key,
    isObject(body.metadata) && body.metadata.promptCacheKey,
  ];
  for (const candidate of candidates) {
    const id = sessionValue(candidate);
    if (id) return "cache:" + id;
  }
  return "";
}

function log(source, error) {
  try {
    if (typeof console !== "undefined" && typeof console.log === "function") {
      console.log(
        "[commandcode-session] " +
          source +
          (error ? " (" + (error.message || error) + ")" : ""),
      );
    }
  } catch (_) {}
}

function derive(ctx, req) {
  if (ctx && ctx.session) {
    const hostSession = sessionValue(ctx.session.id);
    if (hostSession) return { id: hostSession, source: "HOST_SESSION" };
  }

  const headers = req && req.headers;
  for (const name of COMPATIBLE_SESSION_HEADERS) {
    const value = sessionValue(getHeader(headers, name));
    if (value) return { id: value, source: "HEADER_ALIAS" };
  }

  const body = req && req.body;
  const explicit = explicitBodySeed(body);
  if (explicit) {
    return { id: hashedId(ctx, body, explicit), source: "BODY_ID" };
  }

  const cache = promptCacheSeed(body);
  if (cache) {
    return { id: hashedId(ctx, body, cache), source: "PROMPT_CACHE_KEY" };
  }

  const firstUser = firstUserSeed(body);
  if (firstUser) {
    return { id: hashedId(ctx, body, firstUser), source: "FIRST_MESSAGE" };
  }

  return { id: hashedId(ctx, body, "context"), source: "CONTEXT_HASH" };
}

export function outbound(ctx, req) {
  const headers = req && req.headers;
  const rawExisting = getHeader(headers, SESSION_HEADER);
  if (isValidSessionId(rawExisting)) {
    log("PASS");
    return { action: "continue" };
  }

  let result;
  const trimmedExisting = sessionValue(rawExisting);
  if (trimmedExisting) {
    // The earlier value was valid only after trimming (for example, it had a
    // tab or newline around it). Replace the raw header instead of passing it.
    result = { id: trimmedExisting, source: "EXISTING_TRIMMED" };
  } else {
    try {
      result = derive(ctx || {}, req || {});
    } catch (error) {
      result = {
        id: hashedId(ctx || {}, (req && req.body) || {}, "context"),
        source: "ERROR_FALLBACK",
      };
      log(result.source, error);
    }
  }

  if (!isValidSessionId(result.id)) {
    result = {
      id: hashedId(ctx || {}, (req && req.body) || {}, "context"),
      source: "CONTEXT_HASH",
    };
  }

  log(result.source);
  return {
    action: "continue",
    effects: [
      {
        type: "header.patch",
        set: { [SESSION_HEADER]: result.id },
      },
    ],
  };
}
