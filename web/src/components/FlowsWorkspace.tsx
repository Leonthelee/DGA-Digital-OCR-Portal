import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, GitBranch, Search, X } from "lucide-react";
import {
  ApiProblemError,
  getFlowRun,
  listFlowVersions,
  listNodeVersions,
  decideFlowVersion,
  decideNodeVersion,
  newUuid,
  type FlowRun,
  type FlowVersion,
  type NodeContractVersion,
  type ProblemDetails,
} from "../api/client.ts";
import { ProblemBanner } from "./ProblemBanner.tsx";

export function FlowsWorkspace() {
  const [nodes, setNodes] = useState<NodeContractVersion[]>([]);
  const [flows, setFlows] = useState<FlowVersion[]>([]);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);
  const [loading, setLoading] = useState(false);

  const [runJobId, setRunJobId] = useState("");
  const [runManifest, setRunManifest] = useState<FlowRun | null>(null);

  const loadContracts = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setProblem(null);
    try {
      const [nodesPage, flowsPage] = await Promise.all([listNodeVersions(signal), listFlowVersions(signal)]);
      setNodes(nodesPage.items);
      setFlows(flowsPage.items);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      if (err instanceof ApiProblemError) setProblem(err.problem);
      else setProblem({ title: "Error al cargar flujos", status: 500, detail: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadContracts(controller.signal);
    return () => controller.abort();
  }, [loadContracts]);

  async function handleNodeDecision(nodeId: string, version: string, decision: "approved" | "rejected") {
    setProblem(null);
    try {
      await decideNodeVersion(nodeId, version, { decision, comment: `Decided from portal (${decision})` }, newUuid());
      await loadContracts();
    } catch (err) {
      if (err instanceof ApiProblemError) setProblem(err.problem);
    }
  }

  async function handleFlowDecision(flowId: string, version: string, decision: "approved" | "rejected") {
    setProblem(null);
    try {
      await decideFlowVersion(flowId, version, { decision, comment: `Decided from portal (${decision})` }, newUuid());
      await loadContracts();
    } catch (err) {
      if (err instanceof ApiProblemError) setProblem(err.problem);
    }
  }

  async function handleLookupRun(ev: FormEvent) {
    ev.preventDefault();
    if (!runJobId.trim()) return;
    setProblem(null);
    setRunManifest(null);
    try {
      const manifest = await getFlowRun(runJobId.trim());
      setRunManifest(manifest);
    } catch (err) {
      if (err instanceof ApiProblemError) setProblem(err.problem);
    }
  }

  return (
    <div className="workspace" style={{ padding: 0 }}>
      {problem ? <ProblemBanner problem={problem} /> : null}

      <section className="panel">
        <div className="btn-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>
            <GitBranch size={17} /> Versiones de Flujos y Gobernanza Cuatro Ojos (`/flows/v1`)
          </h2>
          <button type="button" className="btn" onClick={() => void loadContracts()} disabled={loading}>
            {loading ? "Actualizando..." : "Recargar contratos"}
          </button>
        </div>

        <h3>Flujos registrados ({flows.length})</h3>
        {flows.length === 0 ? (
          <p className="empty-note">Sin versiones de flujo devueltas (o perfil actual sin scope flows.contracts:read).</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>flowId</th>
                <th>Versión</th>
                <th>Estado</th>
                <th>Autor</th>
                <th>SHA-256 canónico</th>
                <th>Decisión cuatro ojos</th>
              </tr>
            </thead>
            <tbody>
              {flows.map((f) => (
                <tr key={`${f.flowId}-${f.version}`}>
                  <td className="mono">{f.flowId}</td>
                  <td className="mono">{f.version}</td>
                  <td>
                    <span className={`badge ${f.state}`}>{f.state}</span>
                  </td>
                  <td className="mono">{f.author}</td>
                  <td className="mono">{f.contentSha256.slice(0, 14)}...</td>
                  <td>
                    {f.state === "draft" ? (
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void handleFlowDecision(f.flowId, f.version, "approved")}
                        >
                          <Check size={13} /> Aprobar
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={() => void handleFlowDecision(f.flowId, f.version, "rejected")}
                        >
                          <X size={13} /> Rechazar
                        </button>
                      </div>
                    ) : (
                      <span className="mono">{f.decision?.decidedBy ?? "bootstrap"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h3>Contratos de nodo ({nodes.length})</h3>
        {nodes.length === 0 ? (
          <p className="empty-note">Sin contratos de nodo cargados.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>nodeId</th>
                <th>Kind</th>
                <th>Versión</th>
                <th>Estado</th>
                <th>onFailure</th>
                <th>Autor</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map((n) => (
                <tr key={`${n.nodeId}-${n.version}`}>
                  <td className="mono">{n.nodeId}</td>
                  <td className="mono">{n.kind}</td>
                  <td className="mono">{n.version}</td>
                  <td>
                    <span className={`badge ${n.state}`}>{n.state}</span>
                  </td>
                  <td className="mono">{n.onFailure}</td>
                  <td className="mono">{n.author}</td>
                  <td>
                    {n.state === "draft" ? (
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void handleNodeDecision(n.nodeId, n.version, "approved")}
                        >
                          <Check size={13} /> Aprobar
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={() => void handleNodeDecision(n.nodeId, n.version, "rejected")}
                        >
                          <X size={13} /> Rechazar
                        </button>
                      </div>
                    ) : (
                      <span className="mono">{n.decision?.decidedBy ?? "bootstrap"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2>
          <Search size={17} /> Inspector de Run Manifest (`/flows/v1/runs/{`{jobId}`}`)
        </h2>
        <form onSubmit={handleLookupRun} className="btn-row" style={{ alignItems: "center" }}>
          <input
            type="text"
            className="mono"
            placeholder="UUID del job OCR..."
            value={runJobId}
            onChange={(e) => setRunJobId(e.target.value)}
            style={{
              flex: 1,
              minWidth: 260,
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid var(--border)",
            }}
          />
          <button type="submit" className="btn btn-primary">
            Consultar manifiesto
          </button>
        </form>

        {runManifest ? (
          <div style={{ marginTop: 14 }}>
            <table className="kv-table">
              <tbody>
                <tr>
                  <th>Flujo fijado</th>
                  <td className="mono">
                    {runManifest.flowId} v{runManifest.flowVersion} ({runManifest.flowContentSha256.slice(0, 14)}...)
                  </td>
                </tr>
                <tr>
                  <th>Modo</th>
                  <td className="mono">
                    requested={runManifest.requestedMode} → actual={runManifest.mode ?? "—"} (by{" "}
                    {runManifest.modeDecidedBy ?? "—"})
                  </td>
                </tr>
              </tbody>
            </table>
            <table className="data-table" style={{ marginTop: 10 }}>
              <thead>
                <tr>
                  <th>Sección</th>
                  <th>nodeId</th>
                  <th>kind</th>
                  <th>Versión</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {runManifest.steps.map((s, idx) => (
                  <tr key={`${s.nodeId}-${idx}`}>
                    <td className="mono">{s.section}</td>
                    <td className="mono">{s.nodeId}</td>
                    <td className="mono">{s.kind}</td>
                    <td className="mono">{s.nodeVersion}</td>
                    <td>
                      <span className={`badge ${s.outcome}`}>{s.outcome}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}
