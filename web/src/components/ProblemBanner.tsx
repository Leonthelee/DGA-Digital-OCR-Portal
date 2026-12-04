import { AlertTriangle } from "lucide-react";
import type { ProblemDetails } from "../api/client.ts";

export function ProblemBanner({ problem }: { problem: ProblemDetails }) {
  return (
    <div className="problem-box" role="alert">
      <strong>
        <AlertTriangle size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
        HTTP {problem.status} · {problem.code ?? "ERROR"} — {problem.title}
      </strong>
      {problem.detail ? <div>{problem.detail}</div> : null}
      {problem.requiredScope ? (
        <div className="mono" style={{ fontSize: 12, marginTop: 6 }}>
          Scope requerido: {problem.requiredScope} · Scopes activos:{" "}
          {problem.grantedScopes?.length ? problem.grantedScopes.join(", ") : "(ninguno)"}
        </div>
      ) : null}
      {problem.correlationId ? (
        <div className="mono" style={{ fontSize: 11.5, marginTop: 6 }}>
          X-Correlation-Id: {problem.correlationId}
        </div>
      ) : null}
    </div>
  );
}
