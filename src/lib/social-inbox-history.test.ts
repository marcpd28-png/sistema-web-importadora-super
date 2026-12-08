import test from "node:test";
import assert from "node:assert/strict";
import { findSocialAttachment, socialConversationHistory } from "./social-inbox-history";
import { socialInboxApiUrl, socialRequest } from "./social-inbox";
import { socialAttachmentIndex, socialAttachmentScope } from "./social-attachment-index";

test("internal API transport preserves the public attachment origin", async () => {
  const original = global.fetch;
  const keys = ["SOCIAL_INBOX_API_URL", "SOCIAL_INBOX_INTERNAL_API_URL", "SOCIAL_INBOX_API_TOKEN"] as const;
  const previous = keys.map(key => process.env[key]);
  process.env.SOCIAL_INBOX_API_URL = "https://chatbot.tiendavirtualsuper.com/api";
  process.env.SOCIAL_INBOX_INTERNAL_API_URL = "http://127.0.0.1:13123/api";
  process.env.SOCIAL_INBOX_API_TOKEN = "test";
  let requested = "";
  try {
    global.fetch = async url => { requested = String(url); return Response.json({ data: [] }); };
    await socialRequest("/inboxes");
    assert.equal(requested, "http://127.0.0.1:13123/api/v1/inboxes");
    assert.equal(socialInboxApiUrl(), "https://chatbot.tiendavirtualsuper.com/api");
  } finally {
    global.fetch = original;
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
  }
});

test("history starts both reads together, coalesces callers, filters channels and primes attachment metadata", async () => {
  const original = global.fetch;
  const token = process.env.SOCIAL_INBOX_API_TOKEN;
  process.env.SOCIAL_INBOX_API_TOKEN = "history-test";
  const pending = new Map<string, (response: Response) => void>();
  try {
    global.fetch = async url => new Promise<Response>(resolve => { pending.set(new URL(String(url)).pathname, resolve); });
    const first = socialConversationHistory("messenger", "123", "previous-page");
    const second = socialConversationHistory("messenger", "123", "previous-page");
    await Promise.resolve();
    assert.equal(pending.size, 2, "history must start before conversation metadata finishes");
    assert.equal(first, second);
    pending.get("/api/v1/conversations/123/messages")!(Response.json({ data: [
      { id: "11", contactInboxId: "1", text: "Messenger", createdAt: "2026-12-04T00:00:00Z", messageType: "incoming", deletedAt: null, sendError: null, attachments: [{ id: "21", name: "test.jpg", url: "https://example.test/test.jpg" }] },
      { id: "12", contactInboxId: "2", text: "Other channel", createdAt: "2026-12-04T00:00:01Z", messageType: "incoming", deletedAt: null, sendError: null, attachments: [{ id: "22", name: "other.jpg", url: "https://example.test/other.jpg" }] },
    ], nextCursor: "older" }));
    pending.get("/api/v1/conversations/123")!(Response.json({ data: { id: "123", botEnabled: false, contactInboxes: [{ id: "1", channel: "messenger" }] } }));
    const page = await first;
    assert.deepEqual(page.data.map(message => message.id), ["11"]);
    assert.equal(page.botEnabled, false);
    assert.equal(page.nextCursor, "older");
    const scope = socialAttachmentScope("messenger");
    assert.equal(socialAttachmentIndex.find(scope, "123", "11", "21")?.url, "https://example.test/test.jpg");
    assert.equal(socialAttachmentIndex.find(scope, "123", "12", "22"), null);
    assert.equal(socialAttachmentIndex.pageCursor(scope, "123", "11"), "previous-page");
    assert.equal(socialAttachmentIndex.pageCursor(scope, "123", "12"), undefined);
  } finally { global.fetch = original; if (token === undefined) delete process.env.SOCIAL_INBOX_API_TOKEN; else process.env.SOCIAL_INBOX_API_TOKEN = token; }
});

test("channel verification and malformed identifiers fail closed", async () => {
  assert.throws(() => socialConversationHistory("messenger", "../integrations"), /no válida/);
  const original = global.fetch;
  const token = process.env.SOCIAL_INBOX_API_TOKEN;
  process.env.SOCIAL_INBOX_API_TOKEN = "history-test";
  try {
    global.fetch = async url => Response.json(String(url).includes("/messages?")
      ? { data: [{ id: "secret", contactInboxId: "2" }], nextCursor: null }
      : { data: { id: "124", botEnabled: true, contactInboxes: [{ id: "2", channel: "tiktok" }] } });
    await assert.rejects(socialConversationHistory("messenger", "124"), /única cuenta/);
  } finally { global.fetch = original; if (token === undefined) delete process.env.SOCIAL_INBOX_API_TOKEN; else process.env.SOCIAL_INBOX_API_TOKEN = token; }
});

test("four cold image requests share the conversation and both pages, keeping deleted and foreign files private", async () => {
  const original = global.fetch;
  const previousToken = process.env.SOCIAL_INBOX_API_TOKEN;
  process.env.SOCIAL_INBOX_API_TOKEN = "attachment-test";
  const calls: string[] = [];
  try {
    global.fetch = async input => {
      const url = new URL(String(input));
      calls.push(url.pathname + url.search);
      if (!url.pathname.endsWith("/messages")) {
        return Response.json({ data: { contactInboxes: [{ id: "1", channel: "messenger" }] } });
      }
      if (!url.searchParams.has("cursor")) return Response.json({ data: [], nextCursor: "older" });
      return Response.json({ nextCursor: null, data: ["1", "2", "3", "4", "5"].map(id => ({
        id, contactInboxId: id === "4" ? "other" : "1", deletedAt: id === "3" ? "today" : null,
        attachments: [{ id, name: "image.png", url: "/image-" + id }],
      })) });
    };
    const file = (id: string) => findSocialAttachment("messenger", "876", id, id);
    const images = await Promise.all(["1", "2", "3", "4"].map(file));
    assert.deepEqual(images.map(image => image?.url ?? null), ["/image-1", "/image-2", null, null]);
    assert.equal((await file("5"))?.url, "/image-5");
    assert.equal(calls.length, 3);
  } finally {
    global.fetch = original;
    if (previousToken === undefined) delete process.env.SOCIAL_INBOX_API_TOKEN;
    else process.env.SOCIAL_INBOX_API_TOKEN = previousToken;
  }
});

test("late thumbnails revalidate one known page and recover from a stale location", async () => {
  const original = global.fetch;
  const token = process.env.SOCIAL_INBOX_API_TOKEN;
  process.env.SOCIAL_INBOX_API_TOKEN = "delayed-page-test";
  try {
    const scope = socialAttachmentScope("messenger");
    const image = { id: "81", contactInboxId: "1", deletedAt: null, attachments: [{ id: "31", name: "test.jpg", url: "/old" }] };
    for (const mode of ["hit", "deleted", "foreign", "missing", "expired", "busy", "cold"]) {
      const pages: number[] = [];
      const id = String(2000 + ["hit", "deleted", "foreign", "missing", "expired", "busy", "cold"].indexOf(mode));
      if (mode !== "cold") socialAttachmentIndex.remember(scope, id, "1", [image], Date.now() - 30_000, "12");
      global.fetch = async input => {
        const url = new URL(String(input));
        if (!url.pathname.endsWith("/messages")) return Response.json({ data: { contactInboxes: [{ id: "1", channel: "messenger" }] } });
        const page = Number(url.searchParams.get("cursor") || "1");
        pages.push(page);
        if (page === 12 && mode === "expired") return new Response(null, { status: 400 });
        if (page === 12 && mode === "busy") return new Response(null, { status: 429 });
        const targetPage = mode === "missing" || mode === "expired" ? 2 : 12;
        return Response.json({ nextCursor: page < 12 ? String(page + 1) : null, data: page === targetPage ? [{
          ...image, contactInboxId: mode === "foreign" ? "2" : "1", deletedAt: mode === "deleted" ? "today" : null,
          attachments: [{ ...image.attachments[0], url: "/fresh" }],
        }] : [] });
      };
      const read = findSocialAttachment("messenger", id, "81", "31");
      if (mode === "busy") await assert.rejects(read, /demasiadas/);
      else assert.equal((await read)?.url ?? null, ["deleted", "foreign"].includes(mode) ? null : "/fresh");
      if (mode === "cold") assert.deepEqual(pages, Array.from({ length: 12 }, (_, i) => i + 1));
      else assert.deepEqual(pages, mode === "missing" || mode === "expired" ? [12, 1, 2] : [12]);
    }
  } finally {
    global.fetch = original;
    if (token === undefined) delete process.env.SOCIAL_INBOX_API_TOKEN;
    else process.env.SOCIAL_INBOX_API_TOKEN = token;
  }
});
