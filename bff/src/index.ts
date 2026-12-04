import { serve } from "@hono/node-server";
import { createBffApp } from "./app.js";

const port = Number(process.env.PORT ?? "8080");
const upstreamUrl = process.env.DGA_OCR_API_URL ?? "http://127.0.0.1:8006";
const cookieSecret = process.env.BFF_COOKIE_SECRET ?? "dev-only-change-before-staging-32b";
const upstreamJwtSecret = process.env.UPSTREAM_JWT_SECRET ?? "dev-only-change-before-staging-32b";

const app = createBffApp({
  upstreamUrl,
  cookieSecret,
  upstreamJwtSecret,
  secureCookie: process.env.NODE_ENV === "production",
});

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`[bff] DGA-Digital-OCR-Portal BFF listening on http://127.0.0.1:${info.port} -> ${upstreamUrl}`);
});
