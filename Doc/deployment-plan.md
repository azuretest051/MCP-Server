# Deployment Plan: Universal Productivity MCP Server

This plan deploys the MCP server as a **remote Streamable HTTP** service. You can host it on:

| Platform | Runtime model | Best for |
|----------|---------------|----------|
| **[Vercel](https://vercel.com)** | Serverless Function (Express → Fluid compute) | Fast deploys, Streamable HTTP `/mcp` |
| **[Railway](https://railway.app)** | Long-lived container (`Dockerfile`) | Full HTTP + **legacy SSE** (`/sse`) |

Local clients (Cursor, Claude Desktop) keep using **stdio**. Cloud hosts are for remote/custom agents and any client that speaks MCP over HTTP.

**Out of scope on cloud:** `stdio` transport (process-local only). OAuth browser flow (`npm run auth`) stays local; only the resulting refresh token is stored as an env var.

---

## 1. Choose a platform

| Need | Prefer |
|------|--------|
| Streamable HTTP (`/mcp`) only | **Vercel** or Railway |
| Legacy SSE (`/sse` + `/messages`) | **Railway** (Vercel returns `501` for SSE) |
| Sticky in-memory MCP sessions | **Railway** (stateful) |
| Zero-ops Git deploy + preview URLs | **Vercel** (stateless `/mcp`) |

Both platforms need the same secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `MCP_API_KEY`.

---

## 2. Pre-deploy checklist (local)

Complete these **before** creating a Vercel or Railway project.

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

5. Copy the printed **`GOOGLE_REFRESH_TOKEN`** (also written into `token.json`). Paste it into Vercel/Railway env vars — **do not commit** `token.json`, `credentials.json`, or `.env`.

### 2.2 Verify HTTP locally

```bash
npm run build
# Bind like a public host will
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

### 2.3 Repo readiness

- Source is in Git (GitHub/GitLab/Bitbucket) so the host can deploy from the repo.
- `.gitignore` excludes `.env`, `token.json`, `credentials.json`, `dist/`, `logs/`.
- Repo includes:
  - **Vercel:** `src/app.ts` (Express default export), `vercel.json`
  - **Railway:** `Dockerfile`, `.dockerignore`, `railway.toml`

---

## 3. Critical platform settings

These differ from local defaults and **will break** the deploy if wrong.

| Variable / setting | Local default | Cloud value | Why |
|--------------------|---------------|-------------|-----|
| `MCP_TRANSPORT` | `stdio` | `http` (auto if unset on Railway/Vercel) | Remote clients need HTTP |
| `HOST` | `127.0.0.1` | `0.0.0.0` (auto if unset on cloud) | Railway container bind; ignored for listen on Vercel |
| `PORT` | `3000` | Railway: leave unset (injected). Vercel: unused | Do not hardcode on Railway |
| `MCP_API_KEY` | empty | **required** | Public HTTP / serverless refuses to start without it |
| `GOOGLE_REFRESH_TOKEN` | often via `token.json` | **env var** | Ephemeral filesystem; do not upload `token.json` |

Platform detection:

- **Vercel:** `VERCEL` / `VERCEL_ENV` → serverless + **stateless** `/mcp` (`enableJsonResponse`)
- **Railway:** `RAILWAY_*` → long-lived + **stateful** sessions + legacy SSE
- Also detects Render / Fly for generic cloud defaults

Explicit env vars always win over auto-defaults.

---

## 4. Deploy on Vercel

### 4.1 How it works

- Entrypoint: **`src/app.ts`** — imports Express, **default-exports** the app (no `listen()`).
- Vercel wraps that Express app as a **single Function** (Fluid compute).
- Session mode: **stateless** Streamable HTTP (per-request transport). Compatible with serverless cold starts and multiple instances.
- Legacy **`/sse` and `/messages` return `501`** — use Railway if you need SSE.
- Function timeout: `vercel.json` sets `maxDuration: 60` (raise/lower per your Vercel plan limits).

```
Local: npm run auth  →  GOOGLE_REFRESH_TOKEN
                │
                ▼
Git push / vercel deploy
                │
                ▼
   Vercel builds Express from src/app.ts
                │
                ▼
   HTTPS → /health /ready /mcp  (Bearer MCP_API_KEY)
```

### 4.2 Create the project

1. Sign in at [vercel.com](https://vercel.com) → **Add New… → Project**.
2. Import this Git repository.
3. Framework should detect **Express** via `src/app.ts`. Keep root directory as the repo root.
4. Do **not** set an Output Directory for this backend.
5. Add Environment Variables (Production + Preview as needed) before the first deploy:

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

If using SMTP for mail:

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

6. Deploy. Note the URL, e.g. `https://project-m3-mcp-server.vercel.app`.

### 4.3 CLI alternative

```bash
npm i -g vercel
vercel login
vercel link
vercel env add MCP_API_KEY
# …add Google vars similarly
vercel --prod
```

Local Vercel runtime (uses project env):

```bash
npm run vercel:dev
```

### 4.4 Post-deploy checks (Vercel)

Replace `BASE` and `KEY` with your Vercel URL and `MCP_API_KEY`.

```bash
curl -sS https://BASE/health
curl -sS https://BASE/ready
curl -sS -o /dev/null -w "%{http_code}\n" https://BASE/mcp
curl -sS -H "Authorization: Bearer KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\",\"capabilities\":{},\"clientInfo\":{\"name\":\"smoke\",\"version\":\"1.0.0\"}}}" \
  https://BASE/mcp
```

Expect `/health` → `sessionMode: "stateless"`. Expect `/sse` → `501`.

### 4.5 Vercel-specific notes

| Topic | Guidance |
|-------|----------|
| Cold starts | First request after idle may be slower; keep `maxDuration` high enough for Gmail/Docs round-trips |
| Plan limits | Hobby/Pro caps on `maxDuration` differ — align `vercel.json` with your plan |
| SSE | Not supported in serverless mode |
| Secrets | Project → Settings → Environment Variables only; never commit |
| Rollback | Vercel → Deployments → Promote previous deployment |

---

## 5. Deploy on Railway

### 5.1 How it works

- Builder: **`railway.toml`** → Docker (`Dockerfile`), start `node dist/index.js --http`.
- Session mode: **stateful** in-memory Map (Streamable HTTP sessions + legacy SSE).
- Healthcheck: `GET /health`.

```
Local: npm run auth  →  GOOGLE_REFRESH_TOKEN
                │
                ▼
Git push  →  Railway Docker build (tsc in build stage → runtime image)
                │
                ▼
        Start: node dist/index.js --http
                │
                ▼
   Listen 0.0.0.0:$PORT
                │
        ┌───────┴────────┐
        ▼                ▼
   GET /health      /mcp  /sse  (Bearer MCP_API_KEY)
```

### 5.2 Create the service

1. Sign in at [railway.app](https://railway.app) → **New Project**.
2. **Deploy from GitHub repo** → select this repository.
3. Railway reads `railway.toml` and builds with the root **`Dockerfile`** (Node 20).

| Setting | Value (from repo) |
|---------|-------------------|
| **Builder** | `DOCKERFILE` |
| **Dockerfile** | Multi-stage: `npm ci` → `tsc` → production `npm ci --omit=dev` |
| **Start Command** | `node dist/index.js --http` |
| **Healthcheck** | `GET /health` |

Notes:

- Do not use `npm run start:stdio` on Railway.
- If you switch to Nixpacks: Build `npm run build`, Start `node dist/index.js --http`, and ensure the build phase installs `devDependencies` (or move `typescript` into `dependencies`).

### 5.3 Networking & variables

1. **Settings → Networking → Generate Domain** (or custom domain).
2. Optional healthcheck path: `/health`.
3. In **Variables**, set:

```env
GOOGLE_CLIENT_ID=....apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=....
GOOGLE_REFRESH_TOKEN=....
MCP_API_KEY=<long-random-secret>

# Optional overrides (auto-set on Railway if omitted)
# MCP_TRANSPORT=http
# HOST=0.0.0.0
# PORT is provided by Railway — do not hardcode

LOG_LEVEL=info
MAIL_PROVIDER=gmail
GOOGLE_REDIRECT_URI=http://localhost:3001/oauth2callback
```

### 5.4 Post-deploy checks (Railway)

```bash
curl -sS https://BASE/health
curl -sS https://BASE/ready
curl -sS -o /dev/null -w "%{http_code}\n" https://BASE/mcp
curl -sS -H "Authorization: Bearer KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  https://BASE/mcp
```

Functional checks: call `send_email` and `append_to_google_doc` via an MCP HTTP client.

---

## 6. Client connection (after deploy)

### 6.1 Streamable HTTP (preferred — Vercel & Railway)

Endpoint: `https://<your-domain>/mcp`

```http
Authorization: Bearer <MCP_API_KEY>
```

```json
{
  "mcpServers": {
    "universal-productivity-remote": {
      "url": "https://<your-domain>/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_API_KEY>"
      }
    }
  }
}
```

Exact schema varies by client. Prefer Streamable HTTP `/mcp` over legacy SSE when supported.

### 6.2 Legacy SSE (Railway only)

- Connect: `GET https://<railway-domain>/sse` with the same `Authorization` header.
- Messages: `POST https://<railway-domain>/messages?sessionId=...`
- On Vercel these routes return **501**.

### 6.3 Local Cursor / Claude Desktop

Keep using **stdio** against a local `dist/index.js` build. Point remote-only agents at Vercel or Railway.

---

## 7. Optional hardening

| Item | Recommendation |
|------|----------------|
| Custom domain | Vercel Domains or Railway custom domain + HTTPS |
| Key rotation | Rotate `MCP_API_KEY` in host env; update all clients |
| Refresh token expiry | On `invalid_grant` / 401 from Google, re-run `npm run auth` locally and update `GOOGLE_REFRESH_TOKEN` |
| Logging | `LOG_LEVEL=info` (or `warn`); stderr → platform log stream |
| Sessions (Railway) | Cap via `MAX_SESSIONS`; start with **1 replica** (in-memory sessions are not shared) |
| Sessions (Vercel) | Stateless — no sticky session requirement |
| Dockerfile | Node 20 multi-stage, non-root `node` user, `HOST=0.0.0.0` |
| `vercel.json` | `maxDuration` for `/mcp` tool latency headroom |

---

## 8. Rollback & ops

1. **Bad deploy:** Redeploy/promote the previous successful deployment (Vercel Deployments or Railway Deployments).
2. **Config-only fix:** Change env vars → redeploy / restart.
3. **Google auth failure:** Update `GOOGLE_REFRESH_TOKEN` after local `npm run auth`; no code change required.
4. **Crash / 500 loop:** Check logs for missing `GOOGLE_*`, missing `MCP_API_KEY`, or build failures.

---

## 9. Failure modes (quick reference)

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Connection refused (Railway) | `HOST=127.0.0.1` | Unset `HOST` or set `HOST=0.0.0.0` |
| Process / function errors on boot | Missing Google env, refresh token, or `MCP_API_KEY` | Set all four required secrets |
| Vercel build finds wrong entry | Missing `src/app.ts` Express export | Keep `src/app.ts` as default export; CLI stays in `src/index.ts` |
| `/sse` is 501 on Vercel | Expected in serverless mode | Use `/mcp` or deploy SSE on Railway |
| `/mcp` returns 401 | Missing/wrong bearer | Align client header with `MCP_API_KEY` |
| Tools fail with re-auth guidance | Revoked/expired refresh token | Re-run `npm run auth`, update host env |
| `/ready` is 503 | No refresh token loaded | Set `GOOGLE_REFRESH_TOKEN` |
| Tool timeouts on Vercel | Function `maxDuration` too low | Raise in `vercel.json` / plan limits |
| Email/Docs 403 | Wrong account / APIs / scopes | Fix Cloud Console; re-auth with `gmail.send` + `documents` |

---

## 10. Effort estimate

| Phase | Effort |
|-------|--------|
| Local OAuth + HTTP smoke test | ~15–30 min |
| Vercel or Railway project + env + first deploy | ~20–40 min |
| Client wiring + end-to-end tool tests | ~20–40 min |
| Custom domain / hardening | as needed |

---

## 11. Definition of done

### Either platform

- [ ] Service is live on an HTTPS URL
- [ ] `GET /health` → `200` / `{ "status": "ok" }`
- [ ] `GET /ready` → `200` with `hasRefreshToken: true`
- [ ] Unauthenticated `/mcp` → `401` when `MCP_API_KEY` is set
- [ ] MCP client can list tools and call `send_email` and `append_to_google_doc`
- [ ] Secrets exist only in host env vars (not in git)

### Vercel-specific

- [ ] `/health` reports `sessionMode: "stateless"`
- [ ] Clients use Streamable HTTP `/mcp` (not SSE)

### Railway-specific

- [ ] Container healthy; logs show listen on `0.0.0.0`
- [ ] Optional: legacy SSE works if required by a client

---

## Related docs

- [architecture.md](./architecture.md) — system design, routes, env model
- [problemStatement.md](./problemStatement.md) — product requirements
- [../README.md](../README.md) — local setup and client snippets
- [../.env.example](../.env.example) — environment template
- [../vercel.json](../vercel.json) — Vercel function settings
- [../railway.toml](../railway.toml) — Railway Docker + healthcheck
