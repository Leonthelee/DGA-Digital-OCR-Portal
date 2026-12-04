import { decodeJwt } from "jose";
import { describe, expect, it } from "vitest";
import { createBffApp, type BffConfig, type FetchLike } from "../src/app.js";

const TEST_CONFIG: BffConfig = {
  upstreamUrl: "http://upstream.test:8006",
  cookieSecret: "test-cookie-secret-minimum-32-bytes!",
  upstreamJwtSecret: "test-upstream-secret-minimum-32-bytes!",
};

async function loginCookie(app: ReturnType<typeof createBffApp>, personaId: string): Promise<string> {
  const resp = await app.request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personaId }),
  });
  expect(resp.status).toBe(200);
  const setCookie = resp.headers.get("set-cookie");
  expect(setCookie).toBeTruthy();
  expect(setCookie).toContain("HttpOnly");
  return setCookie!.split(";")[0];
}

describe("DGA-Digital-OCR BFF", () => {
  it("returns 401 RFC 9457 BFF-401-001 when no session cookie is present", async () => {
    const app = createBffApp(TEST_CONFIG, async () => new Response("unexpected"));
    const resp = await app.request("/api/ocr/jobs/123");
    expect(resp.status).toBe(401);
    expect(resp.headers.get("content-type")).toContain("application/problem+json");
    const body = (await resp.json()) as Record<string, unknown>;
    expect(body.code).toBe("BFF-401-001");
  });

  it("enforces scopes in the BFF and emits 403 BFF-403-001 without hitting upstream", async () => {
    let calledUpstream = false;
    const fakeFetch: FetchLike = async () => {
      calledUpstream = true;
      return new Response("should not be reached");
    };
    const app = createBffApp(TEST_CONFIG, fakeFetch);
    const cookie = await loginCookie(app, "auditor-solo-lectura");

    const postResp = await app.request("/api/ocr/jobs", {
      method: "POST",
      headers: { Cookie: cookie, "Idempotency-Key": "11111111-1111-4111-8111-111111111111" },
      body: "stub",
    });

    expect(calledUpstream).toBe(false);
    expect(postResp.status).toBe(403);
    expect(postResp.headers.get("content-type")).toContain("application/problem+json");
    const problem = (await postResp.json()) as Record<string, unknown>;
    expect(problem.code).toBe("BFF-403-001");
    expect(problem.requiredScope).toBe("ocr.jobs:write");
  });

  it("forwards valid OCR upload with minted JWT sub, traceparent, Idempotency-Key and streaming body", async () => {
    let capturedUrl = "";
    let capturedHeaders: Headers | null = null;
    let capturedBodyText = "";
    const fakeFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      if (init?.body instanceof ReadableStream) {
        capturedBodyText = await new Response(init.body).text();
      }
      return new Response(JSON.stringify({ jobId: "job-1", state: "queued" }), {
        status: 202,
        headers: {
          "Content-Type": "application/json",
          Location: "/ocr/v1/jobs/job-1",
          "X-Correlation-Id": "corr-from-upstream",
        },
      });
    };

    const app = createBffApp(TEST_CONFIG, fakeFetch);
    const cookie = await loginCookie(app, "operador-oficina-partes");

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("multipart-pdf-stream"));
        controller.close();
      },
    });

    const resp = await app.request("/api/ocr/jobs", {
      method: "POST",
      headers: {
        Cookie: cookie,
        "Content-Type": "multipart/form-data; boundary=abc",
        "Idempotency-Key": "22222222-2222-4222-8222-222222222222",
      },
      body: stream,
      // @ts-expect-error node fetch duplex
      duplex: "half",
    });

    expect(resp.status).toBe(202);
    expect(resp.headers.get("location")).toBe("/ocr/v1/jobs/job-1");
    expect(capturedUrl).toBe("http://upstream.test:8006/ocr/v1/jobs");
    expect(capturedBodyText).toBe("multipart-pdf-stream");
    expect(capturedHeaders!.get("idempotency-key")).toBe("22222222-2222-4222-8222-222222222222");
    expect(capturedHeaders!.get("traceparent")).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

    const authHeader = capturedHeaders!.get("authorization") ?? "";
    expect(authHeader.startsWith("Bearer ")).toBe(true);
    const claims = decodeJwt(authHeader.slice(7));
    expect(claims.sub).toBe("demo-operador-oficina-partes");
  });

  it("preserves Repr-Digest and Cache-Control: no-store on PDF/A result download", async () => {
    const fakeFetch: FetchLike = async () =>
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Cache-Control": "no-store",
          "Repr-Digest": "sha-256=:AAAA:",
        },
      });

    const app = createBffApp(TEST_CONFIG, fakeFetch);
    const cookie = await loginCookie(app, "auditor-solo-lectura");
    const resp = await app.request("/api/ocr/jobs/job-1/results", {
      headers: { Cookie: cookie },
    });

    expect(resp.status).toBe(200);
    expect(resp.headers.get("content-type")).toBe("application/pdf");
    expect(resp.headers.get("cache-control")).toBe("no-store");
    expect(resp.headers.get("repr-digest")).toBe("sha-256=:AAAA:");
  });

  it("enforces flows.contracts:approve on four-eyes decision endpoints", async () => {
    const fakeFetch: FetchLike = async (input) =>
      new Response(JSON.stringify({ version: "1.0.0", state: "approved", url: String(input) }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });

    const app = createBffApp(TEST_CONFIG, fakeFetch);
    const authorCookie = await loginCookie(app, "autor-flujos");
    const denied = await app.request("/api/flows/flows/ocrStandard/versions/1.0.0/decisions", {
      method: "POST",
      headers: { Cookie: authorCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved", comment: "self" }),
    });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as Record<string, unknown>).requiredScope).toBe("flows.contracts:approve");

    const approverCookie = await loginCookie(app, "aprobador-flujos");
    const allowed = await app.request("/api/flows/flows/ocrStandard/versions/1.0.0/decisions", {
      method: "POST",
      headers: { Cookie: approverCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved", comment: "verified" }),
    });
    expect(allowed.status).toBe(201);
  });
});
