import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { meta, outbound } from "../plugin.js";

globalThis.utils = {
  sha256(text, encoding = "hex") {
    const digest = createHash("sha256").update(text, "utf8").digest("hex");
    return encoding === "hex" ? digest : Buffer.from(digest, "hex");
  },
};

const SESSION_HEADER = "CommandCode-Session-Id";
const VALID_SESSION_ID = /^[\x20-\x7E]{1,256}$/;

function baseCtx(overrides = {}) {
  return {
    stage: "outbound",
    format: "openai",
    path: "/v1/chat/completions",
    model: "gpt-4o-mini",
    attempt: 0,
    group: "default",
    user: { id: 7, username: "alice" },
    token: { id: 42, name: "test" },
    instance: { id: "inst1", name: "Command Code" },
    config: {},
    ...overrides,
  };
}

function setHeader(result) {
  assert.equal(result.action, "continue");
  assert.ok(Array.isArray(result.effects));
  const patch = result.effects.find((effect) => effect.type === "header.patch");
  assert.ok(patch);
  const value = patch.set[SESSION_HEADER];
  assert.match(value, VALID_SESSION_ID);
  return value;
}

test("metadata identifies a request-processing plugin", () => {
  assert.equal(meta.apiVersion, 1);
  assert.equal(meta.key, "commandcode-session");
  assert.ok(meta.key.length <= 30);
  assert.match(meta.version, /^\d+\.\d+\.\d+$/);
  assert.equal(typeof outbound, "function");
});

test("an existing CommandCode-Session-Id is left untouched", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "commandcode-session-id": "existing-id" },
  });
  assert.deepEqual(result, { action: "continue" });
});

test("a host session id wins over body-derived ids", () => {
  const result = outbound(baseCtx({ session: { id: "host-session-1", turn: 2 } }), {
    body: { conversation_id: "conv-123", messages: [] },
  });
  assert.equal(setHeader(result), "host-session-1");
});

test("a compatible header from an earlier plugin is reused", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "x-session-id": "client-session-9" },
  });
  assert.equal(setHeader(result), "client-session-9");
});

test("an explicit body conversation id is hashed with the request scope", () => {
  const result = outbound(baseCtx(), {
    body: {
      conversation_id: "conv-123",
      messages: [{ role: "user", content: "Hello from the first turn" }],
    },
  });
  assert.equal(setHeader(result), "46806121-7317-4b2d-afbc-9d676c08d429");
});

test("metadata.session_id is also an explicit body conversation id", () => {
  const result = outbound(baseCtx(), {
    body: { metadata: { session_id: "conv-123" } },
  });
  assert.equal(setHeader(result), "46806121-7317-4b2d-afbc-9d676c08d429");
});

test("prompt_cache_key is used when no explicit conversation id exists", () => {
  const result = outbound(baseCtx(), {
    body: {
      prompt_cache_key: "cache-key-1",
      messages: [{ role: "user", content: "Hello from the first turn" }],
    },
  });
  assert.equal(setHeader(result), "e85c41d8-64ec-4373-ae6e-76308f524c19");
});

test("the first user message produces the same id across three protocols", () => {
  const chat = outbound(baseCtx(), {
    body: {
      messages: [
        { role: "system", content: "You are a test system prompt." },
        { role: "user", content: "Hello from the first turn" },
        { role: "user", content: "This second turn must not change the id." },
      ],
    },
  });
  const anthropic = outbound(baseCtx({ format: "anthropic", path: "/v1/messages" }), {
    body: {
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "Hello from the first turn" }],
        },
        { role: "assistant", content: "Noted." },
        { role: "user", content: "Follow-up." },
      ],
    },
  });
  const responses = outbound(
    baseCtx({ format: "openai_responses", path: "/v1/responses" }),
    {
      body: {
        input: [
          { role: "system", content: "You are a test system prompt." },
          {
            role: "user",
            content: [{ type: "input_text", text: "Hello from the first turn" }],
          },
          { role: "assistant", content: "Noted." },
        ],
      },
    },
  );

  assert.equal(setHeader(chat), "fa840d6f-9366-4583-ad26-469896f04d82");
  assert.equal(setHeader(anthropic), "fa840d6f-9366-4583-ad26-469896f04d82");
  assert.equal(setHeader(responses), "fa840d6f-9366-4583-ad26-469896f04d82");
});

test("a different first user message produces a different id", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Another conversation" }] },
  });
  assert.equal(setHeader(result), "07f8f4c5-168a-4451-a00a-04a637da0992");
});

test("changing only the user changes the id", () => {
  const result = outbound(
    baseCtx({ user: { id: 8, username: "bob" } }),
    { body: { messages: [{ role: "user", content: "Hello from the first turn" }] } },
  );
  assert.equal(setHeader(result), "e971e659-21a0-420d-ab01-d5d047447bd1");
});

test("changing only the token changes the id", () => {
  const result = outbound(
    baseCtx({ token: { id: 43, name: "other-test" } }),
    { body: { messages: [{ role: "user", content: "Hello from the first turn" }] } },
  );
  assert.equal(setHeader(result), "0756c914-05d1-434e-a629-1359eb4bd573");
});

test("changing only the group changes the id", () => {
  const result = outbound(
    baseCtx({ group: "vip" }),
    { body: { messages: [{ role: "user", content: "Hello from the first turn" }] } },
  );
  assert.equal(setHeader(result), "871b964a-9bd7-425b-af3f-995f134aa69f");
});

test("a request without a user message falls back to the request scope", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "system", content: "Only a system message." }] },
  });
  assert.equal(setHeader(result), "0fbaedec-56c7-4531-a890-aa9b2597a213");
});

test("the fallback is deterministic for the same scope", () => {
  const body = { messages: [{ role: "system", content: "Only a system message." }] };
  assert.equal(setHeader(outbound(baseCtx(), { body })), "0fbaedec-56c7-4531-a890-aa9b2597a213");
  assert.equal(setHeader(outbound(baseCtx(), { body })), "0fbaedec-56c7-4531-a890-aa9b2597a213");
});

test("the fallback changes with the token scope", () => {
  const result = outbound(
    baseCtx({ token: { id: 43, name: "other-test" } }),
    { body: { messages: [{ role: "system", content: "Only a system message." }] } },
  );
  assert.equal(setHeader(result), "078863c7-1852-430b-ad12-05327c638432");
});

test("body.user is part of the hash scope", () => {
  const result = outbound(baseCtx(), {
    body: {
      user: "alice-user",
      messages: [{ role: "user", content: "Hello from the first turn" }],
    },
  });
  assert.equal(setHeader(result), "7f37fe97-7b9c-4b88-adc6-ed50a4cecaae");
});

test("an invalid existing header is replaced with a valid id", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "CommandCode-Session-Id": "bad\nvalue" },
  });
  assert.equal(setHeader(result), "fa840d6f-9366-4583-ad26-469896f04d82");
});

test("a tab-wrapped existing header is trimmed and patched", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "CommandCode-Session-Id": "\texisting-id\n" },
  });
  assert.equal(setHeader(result), "existing-id");
});

test("an NBSP-wrapped existing header is trimmed and patched", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "CommandCode-Session-Id": "\u00a0existing-id\u00a0" },
  });
  assert.equal(setHeader(result), "existing-id");
});

test("a 256-character existing header is kept", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "CommandCode-Session-Id": "x".repeat(256) },
  });
  assert.deepEqual(result, { action: "continue" });
});

test("a 257-character existing header is replaced", () => {
  const result = outbound(baseCtx(), {
    body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    headers: { "CommandCode-Session-Id": "x".repeat(257) },
  });
  assert.equal(setHeader(result), "fa840d6f-9366-4583-ad26-469896f04d82");
});

test("a host without utils.sha256 still produces a valid id", () => {
  const saved = globalThis.utils;
  delete globalThis.utils;
  try {
    const result = outbound(baseCtx(), {
      body: { messages: [{ role: "user", content: "Hello from the first turn" }] },
    });
    const value = setHeader(result);
    assert.match(value, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    globalThis.utils = saved;
  }
});
