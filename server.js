const express = require("express");
const { randomBytes, timingSafeEqual } = require("node:crypto");

function createApp({ adminToken, authClient, client }) {
  if (!adminToken || Buffer.byteLength(adminToken) < 32) {
    throw new Error("ADMIN_TOKEN must contain at least 32 bytes");
  }
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  let pending = null;
  let authenticated = false;
  function requireAdmin(req, res, next) {
    const actual = Buffer.from(req.get("Authorization") || "");
    const expected = Buffer.from("Bearer " + adminToken);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return res.status(401).send({ error: "Unauthorized" });
    }
    next();
  }

  app.get("/login", requireAdmin, (req, res) => {
    if (pending && pending.expires > Date.now()) {
      return res.status(409).send({ error: "A login is already in progress" });
    }
    const state = randomBytes(32).toString("hex");
    pending = { state, expires: Date.now() + 10 * 60 * 1000 };
    authenticated = false;
    try {
      res.redirect(authClient.generateAuthURL({ state, code_challenge_method: "s256" }));
    } catch {
      pending = null;
      res.status(502).send({ error: "OAuth start failed" });
    }
  });
  app.get("/callback", async (req, res) => {
    const { code, state } = req.query;
    if (typeof code !== "string" || !code || typeof state !== "string" ||
        !pending || pending.expires <= Date.now() || pending.state !== state ||
        pending.processing) {
      return res.status(400).send({ error: "Invalid or expired OAuth callback" });
    }
    pending.processing = true;
    pending.expires = Infinity;
    try {
      await authClient.requestAccessToken(code);
      authenticated = true;
      res.send({ message: "OAuth authorization completed. Use the authenticated POST endpoint to publish." });
    } catch {
      res.status(502).send({ error: "OAuth callback failed" });
    } finally {
      pending = null;
    }
  });
  app.post("/tweets", requireAdmin, async (req, res) => {
    if (!authenticated) return res.status(409).send({ error: "Complete OAuth first" });
    const text = req.body?.text;
    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).send({ error: "Text is required" });
    }
    try {
      const response = await client.tweets.createTweet({ text });
      res.send(response);
    } catch {
      res.status(502).send({ error: "Failed to post tweet" });
    }
  });
  return app;
}

if (require.main === module) {
  require("dotenv").config({ path: ".env.local" });
  const { Client, auth } = require("twitter-api-sdk");
  const port = process.env.PORT || 3000;
  const callback = process.env.CALLBACK_URL || `http://localhost:${port}/callback`;
  if (!process.env.CLIENT_ID || !process.env.CLIENT_SECRET) {
    throw new Error("CLIENT_ID and CLIENT_SECRET are required");
  }
  const authClient = new auth.OAuth2User({
    client_id: process.env.CLIENT_ID,
    client_secret: process.env.CLIENT_SECRET,
    callback,
    scopes: ["tweet.read", "tweet.write", "users.read"],
  });
  createApp({ adminToken: process.env.ADMIN_TOKEN, authClient, client: new Client(authClient) })
    .listen(port, () => console.log("API server listening"));
}

module.exports = { createApp };
