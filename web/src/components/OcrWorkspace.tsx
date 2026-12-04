import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Download, FileCheck2, FileUp, RefreshCw, ShieldCheck } from "lucide-react";
import {
  ApiProblemError,
  createOcrJob,
  downloadOcrResult,
  getOcrJob,
  newUuid,
  sha256Hex,
  type OcrJob,
  type OcrMode,
  type PdfResult,
  type ProblemDetails,
} from "../api/client.ts";
import { ProblemBanner } from "./ProblemBanner.tsx";

const TERMINAL_STATES = new Set(["completed", "rejected", "failed"]);

export function OcrWorkspace() {
  const [file, setFile] = useState<File | null>(null);
  const [computedHash, setComputedHash] = useState<string>("");
  const [corruptHash, setCorruptHash] = useState(false);
  const [fineDetail, setFineDetail] = useState(false);
  const [mode, setMode] = useState<OcrMode>("auto");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => newUuid());

  const [submitting, setSubmitting] = useState(false);
  const [polling, setPolling] = useState(false);
  const [job, setJob] = useState<OcrJob | null>(null);
  const [locationHeader, setLocationHeader] = useState<string | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);
  const [pdfResult, setPdfResult] = useState<PdfResult | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);

  const pollAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      pollAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!pdfResult) {
      setPdfPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pdfResult.blob);
    setPdfPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [pdfResult]);

  async function handleFileSelect(ev: ChangeEvent<HTMLInputElement>) {
    const selected = ev.target.files?.[0] ?? null;
    setFile(selected);
    setProblem(null);
    if (!selected) {
      setComputedHash("");
      return;
    }
    const buf = await selected.arrayBuffer();
    setComputedHash(await sha256Hex(buf));
  }

  async function pollUntilTerminal(jobId: string) {
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    setPolling(true);
    let delayMs = 350;

    try {
      while (!controller.signal.aborted) {
        const current = await getOcrJob(jobId, controller.signal);
        setJob(current);
        if (TERMINAL_STATES.has(current.state)) {
          if (current.state === "completed") {
            const downloaded = await downloadOcrResult(jobId, controller.signal);
            setPdfResult(downloaded);
          }
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        delayMs = Math.min(Math.round(delayMs * 1.4), 2000);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      if (err instanceof ApiProblemError) {
        setProblem(err.problem);
      } else {
        setProblem({ title: "Error al consultar estado", status: 500, detail: (err as Error).message });
      }
    } finally {
      if (pollAbortRef.current === controller) {
        setPolling(false);
      }
    }
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (!file || !computedHash) return;

    pollAbortRef.current?.abort();
    setSubmitting(true);
    setProblem(null);
    setPdfResult(null);

    const declaredHash = corruptHash ? "0".repeat(64) : computedHash;

    try {
      const { job: created, location } = await createOcrJob({
        file,
        hashSha256: declaredHash,
        fineDetail,
        mode,
        idempotencyKey,
      });
      setJob(created);
      setLocationHeader(location);
      await pollUntilTerminal(created.jobId);
    } catch (err) {
      if (err instanceof ApiProblemError) {
        setProblem(err.problem);
      } else {
        setProblem({ title: "Fallo de envío", status: 500, detail: (err as Error).message });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="ocr-grid">
      <section className="panel" aria-labelledby="ocr-upload-title">
        <h2 id="ocr-upload-title">
          <FileUp size={17} /> Envío de documento PDF escaneado
        </h2>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="pdf-file">Archivo PDF (sin firma digital, 8-bit gris o 24-bit RGB)</label>
            <input
              id="pdf-file"
              type="file"
              accept="application/pdf,.pdf"
              onChange={handleFileSelect}
              className="dropzone"
            />
          </div>

          <div className="field">
            <label htmlFor="hash-preview">SHA-256 calculado en navegador (Web Crypto)</label>
            <input
              id="hash-preview"
              type="text"
              readOnly
              className="mono"
              value={computedHash || "Selecciona un PDF para calcular SHA-256"}
            />
          </div>

          <div className="field">
            <label htmlFor="idem-key">Idempotency-Key (UUID v4)</label>
            <div className="btn-row">
              <input
                id="idem-key"
                type="text"
                className="mono"
                style={{ flex: 1 }}
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
              />
              <button
                type="button"
                className="btn"
                onClick={() => setIdempotencyKey(newUuid())}
                title="Generar nueva clave de idempotencia"
              >
                <RefreshCw size={14} /> Nueva
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="ocr-mode">Modo de flujo (`createOcrJob.mode`)</label>
            <select id="ocr-mode" value={mode} onChange={(e) => setMode(e.target.value as OcrMode)}>
              <option value="auto">auto (decide visionLayout / modeRouter)</option>
              <option value="normalized">normalized (forzado)</option>
              <option value="oldHandwriting">oldHandwriting (forzado)</option>
            </select>
          </div>

          <label className="check-row">
            <input type="checkbox" checked={fineDetail} onChange={(e) => setFineDetail(e.target.checked)} />
            <span>
              Detalle fino / gráficos (<span className="mono">fineDetail=true</span> → exige ≥ 600 dpi)
            </span>
          </label>

          <label className="check-row">
            <input type="checkbox" checked={corruptHash} onChange={(e) => setCorruptHash(e.target.checked)} />
            <span>
              Simular hash alterado (<span className="mono">0000...</span> → prueba{" "}
              <span className="mono">422 OCR-422-002</span>)
            </span>
          </label>

          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="submit" className="btn btn-primary" disabled={!file || submitting}>
              <FileUp size={15} /> {submitting ? "Enviando..." : "Enviar a OCR"}
            </button>
            {job ? (
              <button
                type="button"
                className="btn"
                disabled={polling || !file}
                onClick={() => void pollUntilTerminal(job.jobId)}
              >
                <RefreshCw size={14} /> Reconsultar estado
              </button>
            ) : null}
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby="ocr-status-title" aria-live="polite">
        <h2 id="ocr-status-title">
          <FileCheck2 size={17} /> Estado del trabajo y verificación PDF/A-2b
        </h2>

        {problem ? <ProblemBanner problem={problem} /> : null}

        {!job && !problem ? (
          <p className="empty-note">
            Envía un PDF o cambia el perfil arriba (por ejemplo <span className="mono">sin-permisos</span>) para probar
            en vivo la validación de scopes del BFF (<span className="mono">403</span>) y la cola de{" "}
            <span className="mono">DGA-Digital-OCR</span>.
          </p>
        ) : null}

        {job ? (
          <div style={{ marginTop: problem ? 14 : 0 }}>
            <table className="kv-table">
              <tbody>
                <tr>
                  <th>jobId</th>
                  <td className="mono">{job.jobId}</td>
                </tr>
                <tr>
                  <th>Estado</th>
                  <td>
                    <span className={`badge ${job.state}`}>{job.state}</span>
                    {polling ? (
                      <span className="mono" style={{ marginLeft: 8, fontSize: 12 }}>
                        consultando con backoff...
                      </span>
                    ) : null}
                  </td>
                </tr>
                {locationHeader ? (
                  <tr>
                    <th>Location (202)</th>
                    <td className="mono">{locationHeader}</td>
                  </tr>
                ) : null}
                <tr>
                  <th>SHA-256 entrada</th>
                  <td className="mono">{job.inputHashSha256}</td>
                </tr>
                {job.outputHashSha256 ? (
                  <tr>
                    <th>SHA-256 salida</th>
                    <td className="mono">{job.outputHashSha256}</td>
                  </tr>
                ) : null}
                {job.pageCount ? (
                  <tr>
                    <th>Páginas / Motor</th>
                    <td className="mono">
                      {job.pageCount} pág. · {job.engine ?? "—"} ({job.language ?? "spa"})
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>

            {job.reasons && job.reasons.length > 0 ? (
              <>
                <h3>Motivos de rechazo o fallo (para recaptura única §7.3)</h3>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Páginas afectadas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {job.reasons.map((r, idx) => (
                      <tr key={`${r.code}-${idx}`}>
                        <td className="mono">{r.code}</td>
                        <td className="mono">{r.pages.length ? r.pages.join(", ") : "Documento completo"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}

            {pdfResult && pdfPreviewUrl ? (
              <div style={{ marginTop: 16 }}>
                <div className="btn-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <span className={`badge ${pdfResult.reprDigestMatches ? "completed" : "failed"}`}>
                    <ShieldCheck size={13} />
                    {pdfResult.reprDigestMatches
                      ? "Repr-Digest SHA-256 verificado en navegador"
                      : "Repr-Digest no coincide"}
                  </span>
                  <a
                    href={pdfPreviewUrl}
                    download={`ocr-${job.jobId}.pdf`}
                    className="btn btn-primary"
                    style={{ textDecoration: "none" }}
                  >
                    <Download size={14} /> Descargar PDF/A-2b
                  </a>
                </div>
                <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 6 }}>
                  Cache-Control: {pdfResult.cacheControl ?? "—"} · Repr-Digest: {pdfResult.reprDigestHeader ?? "—"}
                </div>
                <iframe className="pdf-frame" src={pdfPreviewUrl} title={`Vista previa PDF/A ${job.jobId}`} />
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
