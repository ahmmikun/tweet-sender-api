const test = require("node:test");
const assert = require("node:assert/strict");
const { createApp } = require("./server");
test("admin authorization, one-time OAuth state, and POST-only publish", async () => {
  const adminToken = "a".repeat(32);
  let state, tweets = 0, tokenRequests = 0;
  const app = createApp({
    adminToken,
    authClient: {
      generateAuthURL(args) { state = args.state; return "https://example.invalid/login"; },
      async requestAccessToken() { tokenRequests++; },
    },
    client: { tweets: { async createTweet() { tweets++; return { ok: true }; } } },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const headers = { Authorization: "Bearer " + adminToken, "Content-Type": "application/json" };
  try {
    assert.equal((await fetch(base + "/login", { redirect: "manual" })).status, 401);
    assert.equal((await fetch(base + "/tweets?text=bad")).status, 404);
    assert.equal((await fetch(base + "/tweets", { method: "POST", headers, body: '{"text":"ok"}' })).status, 409);
    assert.equal((await fetch(base + "/login", { headers, redirect: "manual" })).status, 302);
    assert.equal(state.length, 64);
    assert.equal((await fetch(base + "/callback?code=x&state=my-state")).status, 400);
    assert.equal(tokenRequests, 0);
    assert.equal((await fetch(base + "/callback?code=x&state=" + state)).status, 200);
    assert.equal((await fetch(base + "/callback?code=x&state=" + state)).status, 400);
    assert.equal(tokenRequests, 1);
    assert.equal((await fetch(base + "/tweets", { method: "POST", body: '{"text":"bad"}' })).status, 401);
    assert.equal((await fetch(base + "/tweets", { method: "POST", headers, body: '{"text":"test"}' })).status, 200);
    assert.equal(tweets, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
