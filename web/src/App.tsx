import { useEffect, useState } from "react";
import { Activity, FileText, GitBranch, Shield } from "lucide-react";
import {
  getHealth,
  getSession,
  switchPersona,
  type HealthStatus,
  type Persona,
  type SessionState,
} from "./api/client.ts";
import { FlowsWorkspace } from "./components/FlowsWorkspace.tsx";
import { OcrWorkspace } from "./components/OcrWorkspace.tsx";

type ActiveTab = "ocr" | "flows";

export function App() {
  const [tab, setTab] = useState<ActiveTab>("ocr");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [session, setSession] = useState<SessionState | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);

  useEffect(() => {
    const controller = new AbortController();

    async function bootstrap() {
      try {
        const [h, s] = await Promise.all([getHealth(controller.signal), getSession(controller.signal)]);
        setHealth(h);
        setPersonas(s.availablePersonas);
        if (!s.authenticated && s.defaultPersonaId) {
          const created = await switchPersona(s.defaultPersonaId);
          setSession({ ...s, authenticated: created.authenticated, persona: created.persona });
        } else {
          setSession(s);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setHealth({ bff: "ok", upstreamUrl: "—", upstreamStatus: "unreachable", upstreamHttpStatus: null });
        }
      }
    }

    void bootstrap();
    return () => controller.abort();
  }, []);

  async function handlePersonaChange(personaId: string) {
    const updated = await switchPersona(personaId);
    setSession((prev) => (prev ? { ...prev, authenticated: updated.authenticated, persona: updated.persona } : prev));
  }

  const upstreamOk = health?.upstreamStatus === "ok";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Shield size={19} />
          </div>
          <div>
            <h1>DGA Digital OCR · Portal de Prueba</h1>
            <p>Navegador → BFF (cookie HttpOnly + scopes) → FastAPI :8006</p>
          </div>
        </div>

        <div className="topbar-controls">
          <span className={`status-pill ${upstreamOk ? "ok" : "bad"}`}>
            <Activity size={13} />
            Backend OCR: {health ? health.upstreamStatus : "verificando..."}
          </span>

          <div className="persona-bar">
            <label htmlFor="persona-select" style={{ fontSize: 12.5, fontWeight: 600 }}>
              Perfil BFF:
            </label>
            <select
              id="persona-select"
              value={session?.persona?.id ?? ""}
              onChange={(e) => void handlePersonaChange(e.target.value)}
            >
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      <div className="scope-strip">
        <span>
          <strong>Identidad (`sub`):</strong> <span className="mono">{session?.persona?.sub ?? "—"}</span> ·{" "}
          {session?.persona?.role ?? ""}
        </span>
        <div className="scope-list" aria-label="Scopes activos en el BFF">
          {session?.persona?.scopes.length ? (
            session.persona.scopes.map((s) => (
              <span key={s} className="scope-chip">
                {s}
              </span>
            ))
          ) : (
            <span className="scope-chip">sin scopes (BFF devolverá 403)</span>
          )}
        </div>
      </div>

      <nav className="tabs" role="tablist" aria-label="Dominios del portal">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "ocr"}
          className="tab-btn"
          onClick={() => setTab("ocr")}
        >
          <FileText size={15} /> Digitalización OCR (`/ocr/v1`)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "flows"}
          className="tab-btn"
          onClick={() => setTab("flows")}
        >
          <GitBranch size={15} /> Flujos y Cuatro Ojos (`/flows/v1`)
        </button>
      </nav>

      <main className="workspace">{tab === "ocr" ? <OcrWorkspace /> : <FlowsWorkspace />}</main>
    </div>
  );
}
