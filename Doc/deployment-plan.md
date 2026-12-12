# Deployment Plan: Universal Productivity MCP Server on Vercel

This plan deploys the MCP server as a **remote Streamable HTTP** service on [Vercel](https://vercel.com). Local clients (Cursor, Claude Desktop) keep using **stdio**; Vercel is for remote/custom agents and any client that can speak MCP over HTTP.

---

## 1. Goal

| Item | Target |
|------|--------|
| Platform | Vercel (Express → single Fluid Function) |
| Transport | Streamable HTTP at `/mcp` (**stateless**) |
| Runtime | Node.js **20+** |
| Public URL | `https://<project>.vercel.app` (or custom domain) |
| Auth | `MCP_API_KEY` bearer on all routes except `/health` and `/ready` |

**Out of scope on Vercel**

- `stdio` transport (process-local only)
- Legacy SSE (`/sse` + `/messages`) — returns **501**; use local `npm run start:http` if you need SSE
- OAuth browser flow (`npm run auth`) — stays local; only the refresh token is stored in Vercel env

---

## 2. Pre-deploy checklist (local)

Complete these **before** creating the Vercel project.

### 2.1 Google Cloud

1. Enable **Gmail API** and **Google Docs API** on the Google Cloud project.
2. Create an OAuth 2.0 Client (Desktop or Web).
3. Confirm `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` work locally.
4. Run OAuth once on your machine:

```bash
npm install
cp .env.example .env
# fill GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
npm run auth
```

5. Copy the printed **`GOOGLE_REFRESH_TOKEN`** (also written into `token.json`). You will paste this into Vercel Environment Variables — **do not commit** `token.json`, `credentials.json`, or `.env`.

### 2.2 Verify HTTP locally

```bash
npm run build
set HOST=0.0.0.0
set MCP_TRANSPORT=http
set MCP_API_KEY=dev-test-key
npm start
```

Smoke checks:

```bash
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/ready
# Expect 401 without key when MCP_API_KEY is set
curl -H "Authorization: Bearer dev-test-key" http://127.0.0.1:3000/mcp
```

Optional: exercise the Vercel entrypoint locally after linking the project:

```bash
npm run vercel:dev
```

### 2.3 Repo readiness

- Source is in Git (e.g. GitHub) so Vercel can deploy from the repo.
- `.gitignore` excludes `.env`, `token.json`, `credentials.json`, `dist/`, `logs/`, `.vercel`.
- Repo includes **`src/app.ts`** (Express default export) and **`vercel.json`**.

---

## 3. Critical Vercel settings

These differ from local defaults and **will break** the deploy if wrong.

| Variable / setting | Local default | Vercel value | Why |
|--------------------|---------------|--------------|-----|
| `MCP_TRANSPORT` | `stdio` | `http` (auto when `VERCEL` is set) | Remote clients need HTTP |
| `HOST` | `127.0.0.1` | auto `0.0.0.0` if unset | Public HTTP path requires `MCP_API_KEY` |
| `PORT` | `3000` | *(unused)* | Serverless — do not rely on listen/`PORT` |
| `MCP_API_KEY` | empty | **required** | App refuses public/serverless HTTP without it |
| `GOOGLE_REFRESH_TOKEN` | often via `token.json` | **env var** | Ephemeral filesystem; do not upload `token.json` |

Platform detection uses `VERCEL` / `VERCEL_ENV`. Explicit env vars always win over auto-defaults.

**Session mode on Vercel:** stateless Streamable HTTP (`enableJsonResponse`). No sticky in-memory sessions across invocations.

---

## 4. Vercel project setup

### 4.1 How it works

```
Local: npm run auth  →  GOOGLE_REFRESH_TOKEN
                │
                ▼
Git push / vercel deploy
                │
                ▼
   Vercel detects Express via src/app.ts
                │
                ▼
   HTTPS → /health /ready /mcp  (Bearer MCP_API_KEY)
```

- Entrypoint: **`src/app.ts`** — imports Express, **default-exports** the app (no `listen()`).
- Vercel wraps that Express app as a **single Function** (Fluid compute by default).
- `vercel.json` sets `buildCommand` / `installCommand` and `maxDuration: 60` for tool latency headroom.

### 4.2 Create the project (dashboard)

1. Sign in at [vercel.com](https://vercel.com) → **Add New… → Project**.
2. Import this Git repository (e.g. `azuretest051/MCP-Server`).
3. Framework should detect **Express** via `src/app.ts`. Keep **Root Directory** as the repo root.
4. Do **not** set an Output Directory for this backend.
5. Add **Environment Variables** (Production + Preview as needed) **before** the first production deploy:

```env
GOOGLE_CLIENT_ID=....apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=....
GOOGLE_REFRESH_TOKEN=....
MCP_API_KEY=<long-random-secret>

# Optional
LOG_LEVEL=info
MAIL_PROVIDER=gmail
GOOGLE_REDIRECT_URI=http://localhost:3001/oauth2callback

# Optional overrides (auto-set on Vercel if omitted)
# MCP_TRANSPORT=http
```

If using SMTP instead of Gmail for mail:

```env
MAIL_PROVIDER=smtp
SMTP_HOST=...
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=...
SMTP_PASS=...
SMTP_FROM=...
```

`GOOGLE_*` credentials are still required for `append_to_google_doc`.

6. Deploy. Note the URL, e.g. `https://mcp-server.vercel.app`.

**Security:** Never put refresh tokens or API keys in the repo, commit messages, or client configs that get committed.

### 4.3 CLI alternative

```bash
npm i -g vercel
vercel login
vercel link
# add secrets (or set them in the dashboard)
vercel env add MCP_API_KEY
vercel env add GOOGLE_CLIENT_ID
vercel env add GOOGLE_CLIENT_SECRET
vercel env add GOOGLE_REFRESH_TOKEN
vercel --prod
```

---

## 5. Post-deploy verification

Replace `BASE` and `KEY` with your Vercel URL and `MCP_API_KEY`.

```bash
# Liveness (no auth) — expect sessionMode: "stateless"
curl -sS https://BASE/health

# Readiness (no auth) — expect hasRefreshToken: true
curl -sS https://BASE/ready

# Protected route — expect 401 without key
curl -sS -o /dev/null -w "%{http_code}\n" https://BASE/mcp

# Initialize via Streamable HTTP (auth gate should pass)
curl -sS -H "Authorization: Bearer KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\",\"capabilities\":{},\"clientInfo\":{\"name\":\"smoke\",\"version\":\"1.0.0\"}}}" \
  https://BASE/mcp
```

Expect `/sse` → **501**.

Functional checks via an MCP HTTP client (or Cursor remote MCP config):

1. `send_email` to a mailbox you control.
2. `append_to_google_doc` with a real `document_id` shared with the Google account that owns the refresh token.

---

## 6. Client connection (after deploy)

### 6.1 Streamable HTTP (required on Vercel)

Endpoint: `https://<your-vercel-domain>/mcp`

Clients must send:

```http
Authorization: Bearer <MCP_API_KEY>
```

Example conceptual config for HTTP-capable MCP clients:

```json
{
  "mcpServers": {
    "universal-productivity-remote": {
      "url": "https://<your-vercel-domain>/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_API_KEY>"
      }
    }
  }
}
```

Exact schema varies by client (Cursor, custom agents, OpenAI tooling).

### 6.2 Legacy SSE

Not available on Vercel (`501`). For SSE during development, run locally:

```bash
MCP_TRANSPORT=http MCP_API_KEY=dev-secret npm run start:http
```

### 6.3 Local Cursor / Claude Desktop

Keep using **stdio** against a local `dist/index.js` build. Point remote-only agents at Vercel.

---

## 7. Optional hardening / production extras

| Item | Recommendation |
|------|----------------|
| Custom domain | Vercel Domains + HTTPS |
| Key rotation | Rotate `MCP_API_KEY` in Vercel env; update all clients |
| Refresh token expiry | On `invalid_grant` / 401 from Google, re-run `npm run auth` locally and update `GOOGLE_REFRESH_TOKEN` |
| Logging | `LOG_LEVEL=info` (or `warn`); stderr → Vercel Runtime Logs |
| Duration | Align `vercel.json` `maxDuration` with your plan limits (Gmail/Docs round-trips) |
| Cold starts | First request after idle may be slower; Fluid compute reduces idle cold starts |

---

## 8. Rollback & ops

1. **Bad deploy:** Vercel → Deployments → Promote previous successful deployment Instant Rollback.
2. **Config-only fix:** Change Environment Variables → Redeploy.
3. **Google auth failure:** Update `GOOGLE_REFRESH_TOKEN` after local `npm run auth`; no code change required.
4. **Function errors:** Check Runtime Logs for missing `GOOGLE_*` / `MCP_API_KEY` or unhandled exceptions.

---

## 9. Failure modes (quick reference)

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Function errors on boot | Missing Google env, refresh token, or `MCP_API_KEY` | Set all four required secrets in Vercel |
| Build / wrong entrypoint | Missing Express export from `src/app.ts` | Keep `src/app.ts` as default export; CLI stays in `src/index.ts` |
| `/mcp` returns 401 | Missing/wrong bearer | Align client header with `MCP_API_KEY` |
| `/sse` returns 501 | Expected on Vercel | Use `/mcp` or local HTTP for SSE |
| Tools fail with re-auth guidance | Revoked/expired refresh token | Re-run `npm run auth`, update Vercel var |
| `/ready` is 503 | No refresh token loaded | Set `GOOGLE_REFRESH_TOKEN` (do not rely on `token.json` on Vercel) |
| Tool timeouts | `maxDuration` too low for plan | Raise in `vercel.json` within plan limits |
| Email/Docs 403 | Wrong Google account or API not enabled / missing scopes | Fix Cloud Console APIs; re-auth with `gmail.send` + `documents` scopes |

---

## 10. Effort estimate

| Phase | Effort |
|-------|--------|
| Local OAuth + HTTP smoke test | ~15–30 min |
| Vercel project + env + first deploy | ~20–40 min |
| Client wiring + end-to-end tool tests | ~20–40 min |
| Custom domain / hardening | as needed |

---

## 11. Definition of done

- [ ] Service is live on a Vercel HTTPS URL
- [ ] `GET /health` → `200` with `sessionMode: "stateless"`
- [ ] `GET /ready` → `200` with `hasRefreshToken: true`
- [ ] Unauthenticated `/mcp` → `401` when `MCP_API_KEY` is set
- [ ] MCP client can list tools and successfully call `send_email` and `append_to_google_doc` via `/mcp`
- [ ] Secrets exist only in Vercel Environment Variables (not in git)

---

## Related docs

- [architecture.md](./architecture.md) — system design, routes, env model
- [problemStatement.md](./problemStatement.md) — product requirements
- [../README.md](../README.md) — local setup and client snippets
- [../.env.example](../.env.example) — environment template
- [../vercel.json](../vercel.json) — build + function `maxDuration`
