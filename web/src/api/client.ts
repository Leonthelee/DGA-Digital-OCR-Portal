import type { components as FlowsSchemas } from "./flows.d.ts";
import type { components as OcrSchemas } from "./ocr.d.ts";

export type OcrJob = OcrSchemas["schemas"]["Job"];
export type OcrReason = OcrSchemas["schemas"]["Reason"];
export type OcrMode = NonNullable<OcrSchemas["schemas"]["JobRequest"]["mode"]>;
export type NodeContractVersion = FlowsSchemas["schemas"]["NodeContractVersion"];
export type FlowVersion = FlowsSchemas["schemas"]["FlowVersion"];
export type FlowRun = FlowsSchemas["schemas"]["FlowRun"];
export type DecisionRequest = FlowsSchemas["schemas"]["DecisionRequest"];

export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code?: string;
  correlationId?: string;
  requiredScope?: string;
  grantedScopes?: string[];
  [key: string]: unknown;
}

export interface Persona {
  id: string;
  label: string;
  role: string;
  sub: string;
  scopes: string[];
}

export interface SessionState {
  authenticated: boolean;
  persona: Persona | null;
  availablePersonas: Persona[];
  defaultPersonaId: string;
}

export interface HealthStatus {
  bff: string;
  upstreamUrl: string;
  upstreamStatus: "ok" | "degraded" | "unreachable";
  upstreamHttpStatus: number | null;
}

export interface CollectionPage<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
}

export class ApiProblemError extends Error {
  readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super(`${problem.code ?? problem.status}: ${problem.title}`);
    this.problem = problem;
  }
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Base64(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function newUuid(): string {
  return crypto.randomUUID();
}

async function parseProblemOrThrow(resp: Response): Promise<never> {
  const correlationId = resp.headers.get("x-correlation-id") ?? undefined;
  let body: Record<string, unknown> = {};
  try {
    body = (await resp.json()) as Record<string, unknown>;
  } catch {
    body = { title: resp.statusText || "Error HTTP", detail: `Respuesta inesperada HTTP ${resp.status}` };
  }
  throw new ApiProblemError({
    title: typeof body.title === "string" ? body.title : `Error HTTP ${resp.status}`,
    status: typeof body.status === "number" ? body.status : resp.status,
    detail: typeof body.detail === "string" ? body.detail : undefined,
    code: typeof body.code === "string" ? body.code : undefined,
    correlationId: typeof body.correlationId === "string" ? body.correlationId : correlationId,
    requiredScope: typeof body.requiredScope === "string" ? body.requiredScope : undefined,
    grantedScopes: Array.isArray(body.grantedScopes) ? (body.grantedScopes as string[]) : undefined,
    ...body,
  });
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, { credentials: "same-origin", ...init });
  if (!resp.ok) await parseProblemOrThrow(resp);
  return (await resp.json()) as T;
}

export async function getHealth(signal?: AbortSignal): Promise<HealthStatus> {
  const resp = await fetch("/api/health", { credentials: "same-origin", signal });
  return (await resp.json()) as HealthStatus;
}

export async function getSession(signal?: AbortSignal): Promise<SessionState> {
  return requestJson<SessionState>("/api/session", { signal });
}

export async function switchPersona(personaId: string): Promise<{ authenticated: boolean; persona: Persona }> {
  return requestJson("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personaId }),
  });
}

export async function clearSession(): Promise<void> {
  await requestJson("/api/session", { method: "DELETE" });
}

export async function createOcrJob(params: {
  file: File;
  hashSha256: string;
  fineDetail: boolean;
  mode: OcrMode;
  idempotencyKey: string;
  signal?: AbortSignal;
}): Promise<{ job: OcrJob; location: string | null }> {
  const form = new FormData();
  form.append("file", params.file, params.file.name);
  form.append("hashSha256", params.hashSha256);
  form.append("fineDetail", String(params.fineDetail));
  form.append("mode", params.mode);

  const resp = await fetch("/api/ocr/jobs", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Idempotency-Key": params.idempotencyKey },
    body: form,
    signal: params.signal,
  });
  if (!resp.ok) await parseProblemOrThrow(resp);
  const job = (await resp.json()) as OcrJob;
  return { job, location: resp.headers.get("location") };
}

export async function getOcrJob(jobId: string, signal?: AbortSignal): Promise<OcrJob> {
  return requestJson<OcrJob>(`/api/ocr/jobs/${encodeURIComponent(jobId)}`, { signal });
}

export interface PdfResult {
  blob: Blob;
  actualSha256Hex: string;
  actualSha256Base64: string;
  reprDigestHeader: string | null;
  reprDigestMatches: boolean;
  cacheControl: string | null;
}

export async function downloadOcrResult(jobId: string, signal?: AbortSignal): Promise<PdfResult> {
  const resp = await fetch(`/api/ocr/jobs/${encodeURIComponent(jobId)}/results`, {
    credentials: "same-origin",
    signal,
  });
  if (!resp.ok) await parseProblemOrThrow(resp);

  const reprDigestHeader = resp.headers.get("repr-digest");
  const cacheControl = resp.headers.get("cache-control");
  const buf = await resp.arrayBuffer();
  const [actualSha256Hex, actualSha256Base64] = await Promise.all([sha256Hex(buf), sha256Base64(buf)]);
  const expectedHeader = `sha-256=:${actualSha256Base64}:`;
  return {
    blob: new Blob([buf], { type: "application/pdf" }),
    actualSha256Hex,
    actualSha256Base64,
    reprDigestHeader,
    reprDigestMatches: reprDigestHeader === expectedHeader,
    cacheControl,
  };
}

export async function listNodeVersions(signal?: AbortSignal): Promise<CollectionPage<NodeContractVersion>> {
  return requestJson<CollectionPage<NodeContractVersion>>("/api/flows/nodes?size=50", { signal });
}

export async function decideNodeVersion(
  nodeId: string,
  version: string,
  body: DecisionRequest,
  idempotencyKey: string,
): Promise<NodeContractVersion> {
  return requestJson<NodeContractVersion>(
    `/api/flows/nodes/${encodeURIComponent(nodeId)}/versions/${encodeURIComponent(version)}/decisions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(body),
    },
  );
}

export async function listFlowVersions(signal?: AbortSignal): Promise<CollectionPage<FlowVersion>> {
  return requestJson<CollectionPage<FlowVersion>>("/api/flows/flows?size=50", { signal });
}

export async function decideFlowVersion(
  flowId: string,
  version: string,
  body: DecisionRequest,
  idempotencyKey: string,
): Promise<FlowVersion> {
  return requestJson<FlowVersion>(
    `/api/flows/flows/${encodeURIComponent(flowId)}/versions/${encodeURIComponent(version)}/decisions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(body),
    },
  );
}

export async function getFlowRun(jobId: string, signal?: AbortSignal): Promise<FlowRun> {
  return requestJson<FlowRun>(`/api/flows/runs/${encodeURIComponent(jobId)}`, { signal });
}
