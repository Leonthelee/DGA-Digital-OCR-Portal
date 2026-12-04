import crypto from "node:crypto";
import type { Context } from "hono";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  DEFAULT_PERSONA_ID,
  PERSONAS,
  SESSION_COOKIE_NAME,
  findPersona,
  mintUpstreamToken,
  signSessionCookie,
  verifySessionCookie,
  type Persona,
} from "./auth.js";

export interface BffConfig {
  upstreamUrl: string;
  cookieSecret: string;
  upstreamJwtSecret: string;
  secureCookie?: boolean;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit & { duplex?: "half" }) => Promise<Response>;

const FORWARD_RESPONSE_HEADERS = [
  "content-type",
  "location",
  "cache-control",
  "repr-digest",
  "x-correlation-id",
  "retry-after",
] as const;

function problem(
  c: Context,
  status: 400 | 401 | 403 | 502,
  code: string,
  title: string,
  detail: string,
  extra?: Record<string, unknown>,
): Response {
  const correlationId = c.req.header("x-correlation-id") ?? crypto.randomUUID();
  return c.json(
    {
      type: `https://dga.cl/problems/${code.toLowerCase()}`,
      title,
      status,
      detail,
      instance: c.req.path,
      code,
      correlationId,
      ...extra,
    },
    status,
    { "Content-Type": "application/problem+json", "X-Correlation-Id": correlationId },
  );
}

function buildTraceHeaders(c: Context): { correlationId: string; traceparent: string } {
  const correlationId = c.req.header("x-correlation-id") ?? crypto.randomUUID();
  const traceId = crypto.randomBytes(16).toString("hex");
  const spanId = crypto.randomBytes(8).toString("hex");
  const traceparent = c.req.header("traceparent") ?? `00-${traceId}-${spanId}-01`;
  return { correlationId, traceparent };
}

async function resolveAuthorizedPersona(
  c: Context,
  config: BffConfig,
  requiredScope: string,
): Promise<{ persona: Persona } | { error: Response }> {
  const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawCookie) {
    return {
      error: problem(
        c,
        401,
        "BFF-401-001",
        "Sesión no iniciada",
        "No hay una sesión activa en el BFF. Selecciona un perfil demo para continuar.",
      ),
    };
  }
  const persona = await verifySessionCookie(rawCookie, config.cookieSecret);
  if (!persona) {
    return {
      error: problem(
        c,
        401,
        "BFF-401-001",
        "Sesión inválida o expirada",
        "La cookie de sesión del BFF no es válida. Vuelve a iniciar sesión.",
      ),
    };
  }
  if (!persona.scopes.includes(requiredScope)) {
    return {
      error: problem(
        c,
        403,
        "BFF-403-001",
        "Permisos insuficientes (scope requerido en BFF)",
        `El perfil '${persona.label}' no tiene el scope '${requiredScope}'.`,
        { requiredScope, grantedScopes: persona.scopes },
      ),
    };
  }
  return { persona };
}

function copyUpstreamHeaders(upstream: Response, fallbackCorrelationId: string): Headers {
  const headers = new Headers();
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const val = upstream.headers.get(name);
    if (val !== null) headers.set(name, val);
  }
  if (!headers.has("x-correlation-id")) {
    headers.set("x-correlation-id", fallbackCorrelationId);
  }
  return headers;
}

async function proxyUpstream(
  c: Context,
  config: BffConfig,
  fetchImpl: FetchLike,
  requiredScope: string,
  upstreamPath: string,
  options: { streamRequestBody?: boolean; jsonBody?: boolean } = {},
): Promise<Response> {
  const auth = await resolveAuthorizedPersona(c, config, requiredScope);
  if ("error" in auth) return auth.error;

  const { correlationId, traceparent } = buildTraceHeaders(c);
  const bearer = await mintUpstreamToken(auth.persona, config.upstreamJwtSecret);
  const query = new URL(c.req.url).search;
  const targetUrl = `${config.upstreamUrl.replace(/\/$/, "")}${upstreamPath}${query}`;

  const headers = new Headers({
    Authorization: `Bearer ${bearer}`,
    "X-Correlation-Id": correlationId,
    traceparent,
  });

  for (const passHeader of ["content-type", "content-length", "idempotency-key", "accept"]) {
    const val = c.req.header(passHeader);
    if (val !== undefined) headers.set(passHeader, val);
  }

  const init: RequestInit & { duplex?: "half" } = {
    method: c.req.method,
    headers,
  };

  if (options.streamRequestBody && c.req.raw.body) {
    init.body = c.req.raw.body;
    init.duplex = "half";
  } else if (options.jsonBody) {
    init.body = await c.req.text();
  }

  try {
    const upstream = await fetchImpl(targetUrl, init);
    const responseHeaders = copyUpstreamHeaders(upstream, correlationId);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Error de red con el backend OCR";
    return problem(c, 502, "BFF-502-001", "Backend DGA-Digital-OCR no disponible", detail);
  }
}

export function createBffApp(config: BffConfig, fetchImpl: FetchLike = fetch): Hono {
  const app = new Hono();

  app.get("/api/health", async (c) => {
    const base = config.upstreamUrl.replace(/\/$/, "");
    try {
      const resp = await fetchImpl(`${base}/ocr/v1/healthz/liveness`, { method: "GET" });
      return c.json({
        bff: "ok",
        upstreamUrl: base,
        upstreamStatus: resp.ok ? "ok" : "degraded",
        upstreamHttpStatus: resp.status,
      });
    } catch {
      return c.json(
        {
          bff: "ok",
          upstreamUrl: base,
          upstreamStatus: "unreachable",
          upstreamHttpStatus: null,
        },
        503,
      );
    }
  });

  app.get("/api/session", async (c) => {
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    const active = rawCookie ? await verifySessionCookie(rawCookie, config.cookieSecret) : null;
    return c.json({
      authenticated: active !== null,
      persona: active,
      availablePersonas: PERSONAS,
      defaultPersonaId: DEFAULT_PERSONA_ID,
    });
  });

  app.post("/api/session", async (c) => {
    let body: { personaId?: string } = {};
    try {
      body = (await c.req.json()) as { personaId?: string };
    } catch {
      return problem(c, 400, "BFF-400-001", "Cuerpo JSON inválido", "Se esperaba { personaId }.");
    }
    const persona = findPersona(body.personaId);
    if (!persona) {
      return problem(c, 400, "BFF-400-002", "Perfil demo desconocido", `Perfil inválido: ${String(body.personaId)}`);
    }
    const cookieVal = await signSessionCookie(persona.id, config.cookieSecret);
    setCookie(c, SESSION_COOKIE_NAME, cookieVal, {
      httpOnly: true,
      sameSite: "Lax",
      secure: config.secureCookie ?? false,
      path: "/",
      maxAge: 60 * 60 * 8,
    });
    return c.json({ authenticated: true, persona });
  });

  app.delete("/api/session", (c) => {
    deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
    return c.json({ authenticated: false, persona: null });
  });

  // --- OCR domain (/ocr/v1) ---
  app.post("/api/ocr/jobs", (c) =>
    proxyUpstream(c, config, fetchImpl, "ocr.jobs:write", "/ocr/v1/jobs", { streamRequestBody: true }),
  );

  app.get("/api/ocr/jobs/:jobId", (c) =>
    proxyUpstream(c, config, fetchImpl, "ocr.jobs:read", `/ocr/v1/jobs/${encodeURIComponent(c.req.param("jobId"))}`),
  );

  app.get("/api/ocr/jobs/:jobId/results", (c) =>
    proxyUpstream(
      c,
      config,
      fetchImpl,
      "ocr.jobs:read",
      `/ocr/v1/jobs/${encodeURIComponent(c.req.param("jobId"))}/results`,
    ),
  );

  // --- Flows domain (/flows/v1) ---
  app.get("/api/flows/nodes", (c) => proxyUpstream(c, config, fetchImpl, "flows.contracts:read", "/flows/v1/nodes"));

  app.post("/api/flows/nodes/:nodeId/versions", (c) =>
    proxyUpstream(
      c,
      config,
      fetchImpl,
      "flows.contracts:write",
      `/flows/v1/nodes/${encodeURIComponent(c.req.param("nodeId"))}/versions`,
      { jsonBody: true },
    ),
  );

  app.post("/api/flows/nodes/:nodeId/versions/:version/decisions", (c) =>
    proxyUpstream(
      c,
      config,
      fetchImpl,
      "flows.contracts:approve",
      `/flows/v1/nodes/${encodeURIComponent(c.req.param("nodeId"))}/versions/${encodeURIComponent(c.req.param("version"))}/decisions`,
      { jsonBody: true },
    ),
  );

  app.get("/api/flows/flows", (c) => proxyUpstream(c, config, fetchImpl, "flows.contracts:read", "/flows/v1/flows"));

  app.post("/api/flows/flows/:flowId/versions", (c) =>
    proxyUpstream(
      c,
      config,
      fetchImpl,
      "flows.contracts:write",
      `/flows/v1/flows/${encodeURIComponent(c.req.param("flowId"))}/versions`,
      { jsonBody: true },
    ),
  );

  app.post("/api/flows/flows/:flowId/versions/:version/decisions", (c) =>
    proxyUpstream(
      c,
      config,
      fetchImpl,
      "flows.contracts:approve",
      `/flows/v1/flows/${encodeURIComponent(c.req.param("flowId"))}/versions/${encodeURIComponent(c.req.param("version"))}/decisions`,
      { jsonBody: true },
    ),
  );

  app.get("/api/flows/runs/:jobId", (c) =>
    proxyUpstream(c, config, fetchImpl, "flows.runs:read", `/flows/v1/runs/${encodeURIComponent(c.req.param("jobId"))}`),
  );

  return app;
}
