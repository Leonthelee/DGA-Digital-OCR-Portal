import { SignJWT, jwtVerify } from "jose";

export interface Persona {
  id: string;
  label: string;
  role: string;
  sub: string;
  scopes: string[];
}

export const PERSONAS: readonly Persona[] = [
  {
    id: "operador-oficina-partes",
    label: "Operador Oficina de Partes",
    role: "Envía escaneos y consulta resultados OCR + manifiestos",
    sub: "demo-operador-oficina-partes",
    scopes: ["ocr.jobs:write", "ocr.jobs:read", "flows.contracts:read", "flows.runs:read"],
  },
  {
    id: "auditor-solo-lectura",
    label: "Auditor Solo Lectura",
    role: "Consulta trabajos OCR y manifiestos (403 al subir o aprobar)",
    sub: "demo-auditor-lectura",
    scopes: ["ocr.jobs:read", "flows.contracts:read", "flows.runs:read"],
  },
  {
    id: "autor-flujos",
    label: "Autor de Contratos y Flujos",
    role: "Propone borradores de nodos/flujos (403 al aprobar cuatro ojos)",
    sub: "demo-autor-flujos",
    scopes: ["ocr.jobs:read", "flows.contracts:read", "flows.contracts:write", "flows.runs:read"],
  },
  {
    id: "aprobador-flujos",
    label: "Aprobador (Cuatro Ojos)",
    role: "Aprueba, rechaza o retira versiones propuestas por otro autor",
    sub: "demo-aprobador-flujos",
    scopes: ["ocr.jobs:read", "flows.contracts:read", "flows.contracts:approve", "flows.runs:read"],
  },
  {
    id: "sin-permisos",
    label: "Usuario Sin Permisos",
    role: "Sesión autenticada sin scopes (prueba real de 403 en el BFF)",
    sub: "demo-sin-permisos",
    scopes: [],
  },
] as const;

export const DEFAULT_PERSONA_ID = PERSONAS[0].id;
export const SESSION_COOKIE_NAME = "dga_ocr_portal_session";

export function findPersona(id: string | undefined): Persona | undefined {
  return PERSONAS.find((p) => p.id === id);
}

export async function signSessionCookie(personaId: string, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ pid: personaId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(key);
}

export async function verifySessionCookie(token: string, secret: string): Promise<Persona | null> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (typeof payload.pid !== "string") return null;
    return findPersona(payload.pid) ?? null;
  } catch {
    return null;
  }
}

export async function mintUpstreamToken(persona: Persona, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ sub: persona.sub, scope: persona.scopes.join(" ") })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}
