# DGA Digital OCR · Portal de Prueba (Front + BFF)

Portal web desacoplado para operar y auditar [`DGA-Digital-OCR`](../DGA-Digital-OCR) sin modificar su arquitectura hexagonal ni sus contratos OpenAPI.

```text
Navegador (React + Vite :5173)
  │  cookie HttpOnly (sin JWT en localStorage)
  │  SHA-256 Web Crypto + Idempotency-Key UUID
  ▼
BFF (Hono :8080)
  │  valida sesión y scopes → emite 403 RFC 9457 si falta el scope
  │  inyecta JWT con sub + traceparent + streaming multipart (sin bufferizar PDF)
  ▼
DGA-Digital-OCR (FastAPI :8006)
     /ocr/v1 · /flows/v1
```

## Requisitos

- Node.js 22+ / npm
- Backend `DGA-Digital-OCR` corriendo en `http://127.0.0.1:8006` (por ejemplo con `docker compose up -d --wait --build`)

## Uso en local

```bash
cp .env.example .env
npm install
npm run gen:api   # regenera tipos TS desde ../DGA-Digital-OCR/specs/design/*/openapi.yaml
npm test          # tests del BFF (401, 403, streaming, Repr-Digest, cuatro ojos)
npm run build     # typecheck + build de producción
npm run dev       # levanta BFF (:8080) y Web (:5173)
```

Abre `http://localhost:5173` y usa el selector **Perfil BFF** en el encabezado para probar distintos scopes (incluyendo `sin-permisos` para verificar el `403 BFF-403-001` y `autor-flujos` vs `aprobador-flujos` para gobernanza de cuatro ojos).
