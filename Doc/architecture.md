# Architecture: Universal Productivity MCP Server

## 1. Purpose

This document defines the system architecture for a production-ready **Model Context Protocol (MCP)** server that exposes two productivity tools:

| Tool | Purpose |
|------|---------|
| `send_email` | Send email via Gmail API (primary) or SMTP (fallback) |
| `append_to_google_doc` | Append text to an existing Google Doc without overwriting |

The server must work with **Cursor**, **Claude Desktop**, **OpenAI/ChatGPT integrations**, **Antigravity**, and custom agents by supporting both **stdio** and **Streamable HTTP / SSE** transports.

---

## 2. Design Goals

1. **Universal client compatibility** — one codebase, two transports (`stdio`, `http`).
2. **Zero-pollution logging** — in stdio mode, `stdout` is reserved for JSON-RPC; all logs go to `stderr` and/or `logs/mcp-server.log`.
3. **Strict input validation** — Zod schemas on every tool so LLMs get clear, self-documenting parameters.
4. **Actionable errors** — tool failures return MCP `isError: true` with guidance (expired token, 403/404, rate limits).
5. **Modular layout** — auth, tools, transports, and server wiring are separate modules.
6. **Secure remote access** — optional `MCP_API_KEY` bearer auth on HTTP endpoints.

---

## 3. Tech Stack

| Layer | Choice |
|-------|--------|
| Runtime | Node.js 20+ |
| Language | TypeScript (ESM) |
| MCP SDK | `@modelcontextprotocol/sdk` |
| Validation | Zod |
| Google APIs | `googleapis` (Gmail + Docs) |
| SMTP fallback | `nodemailer` |
| HTTP server | Express 5 |
| Config | `dotenv` + Zod-parsed env |
| OAuth setup CLI | Local callback server + `open` |

---

## 4. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     MCP Clients                                  │
│  Cursor / Claude Desktop / Custom Agents / OpenAI tooling        │
└───────────────┬─────────────────────────────┬───────────────────┘
                │ stdio (JSON-RPC)            │ HTTP / SSE
                ▼                             ▼
┌───────────────────────────┐   ┌─────────────────────────────────┐
│  StdioServerTransport     │   │  Express app                     │
│  (local process)          │   │  /mcp  Streamable HTTP           │
│                           │   │  /sse + /messages  legacy SSE    │
│                           │   │  /health, /ready                 │
│                           │   │  Bearer MCP_API_KEY (optional)   │
└───────────────┬───────────┘   └────────────────┬────────────────┘
                │                                │
                └──────────────┬─────────────────┘
                               ▼
                 ┌─────────────────────────────┐
                 │  McpServer (per session)     │
                 │  registerTool:              │
                 │   • send_email              │
                 │   • append_to_google_doc    │
                 └──────────────┬──────────────┘
                                ▼
                 ┌─────────────────────────────┐
                 │  Tool handlers              │
                 │  Zod parse → Google/SMTP    │
                 │  → success / isError result │
                 └──────────────┬──────────────┘
                                ▼
                 ┌─────────────────────────────┐
                 │  Google OAuth2 client       │
                 │  refresh_token → access     │
                 │  Gmail API / Docs API       │
                 │  (SMTP optional for mail)   │
                 └─────────────────────────────┘
```

---

## 5. Repository Layout

```
Project-M3-MCP Server/
├── Doc/
│   ├── ProblemStatement.txt      # Product requirements
│   ├── problemStatement.md       # Markdown copy of requirements
│   ├── architecture.md           # This document
│   └── deployment-plan.md        # Vercel + Railway deploy guide
├── src/
│   ├── index.ts                  # CLI entry: load config, pick transport
│   ├── app.ts                    # Vercel Express default export (stateless HTTP)
│   ├── config.ts                 # Env + argv + token.json loading
│   ├── server.ts                 # McpServer factory + tool registration
│   ├── auth/
│   │   └── google.ts             # OAuth2 client, Gmail/Docs factories
│   ├── tools/
│   │   ├── email.ts              # send_email schema + handler
│   │   └── docs.ts               # append_to_google_doc schema + handler
│   ├── transports/
│   │   ├── stdio.ts              # Local stdio transport
│   │   └── http.ts               # createHttpApp + listen (stateful/stateless)
│   └── lib/
│       ├── logger.ts             # stderr + optional file logger
│       └── errors.ts             # MCP success/error mapping
├── scripts/
│   └── auth-setup.ts             # One-time OAuth → token.json / refresh token
├── logs/                         # Runtime logs (gitignored)
├── .env.example
├── .gitignore
├── .dockerignore
├── Dockerfile                 # Multi-stage image for Railway
├── railway.toml               # Docker builder + /health + HTTP start
├── vercel.json                # Vercel maxDuration + build
├── package.json
├── tsconfig.json
└── README.md
```

---

## 6. Module Responsibilities

### 6.1 `src/index.ts`

- Load and validate configuration.
- Initialize Google auth and logger.
- Dispatch to `stdio` or `http` based on `MCP_TRANSPORT` / CLI flags (`--transport`, `--http`, `--stdio`).
- Fatal errors always written to `stderr`, never `stdout`.

### 6.2 `src/config.ts`

- Load `.env` via `dotenv`.
- Validate with Zod:
  - Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_REFRESH_TOKEN`
  - HTTP: `PORT` (default `3000`), `HOST`, `MCP_API_KEY`
  - Runtime: `MCP_TRANSPORT`, `LOG_LEVEL`, `MAIL_PROVIDER`
  - SMTP (when `MAIL_PROVIDER=smtp`): `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
- Fallback: read `refresh_token` from `token.json` if env var is absent.
- Export `GOOGLE_SCOPES`:
  - `https://www.googleapis.com/auth/gmail.send`
  - `https://www.googleapis.com/auth/documents`

### 6.3 `src/server.ts`

- Create `McpServer` with name `universal-productivity-mcp` / version `1.0.0`.
- Register both tools with titles, descriptions, Zod `inputSchema`, and annotations.
- Instantiated **per HTTP session** so transports do not share mutable session state incorrectly.
- Stdio mode uses a single long-lived instance.

### 6.4 `src/auth/google.ts`

- Build `google.auth.OAuth2` from client id/secret/redirect.
- Set credentials from refresh token; listen for token refresh events (debug log only).
- Lazy-create Gmail (`v1`) and Docs (`v1`) clients bound to the shared OAuth client.

### 6.5 Tool: `send_email` (`src/tools/email.ts`)

**Input**

| Field | Type | Required | Default | Notes |
|-------|------|----------|---------|-------|
| `to` | email string | yes | — | Recipient |
| `subject` | string | yes | — | Subject line |
| `body` | string | yes | — | Plain or HTML |
| `cc` | email[] | no | — | CC list |
| `is_html` | boolean | no | `false` | Treat body as HTML |

**Behavior**

1. Parse args with Zod.
2. If `MAIL_PROVIDER=gmail` (default): build MIME, base64url-encode, call `gmail.users.messages.send`.
3. If `MAIL_PROVIDER=smtp`: send via nodemailer with configured SMTP credentials.
4. Return structured JSON (`messageId`, `to`, `subject`, provider) or `isError: true`.

### 6.6 Tool: `append_to_google_doc` (`src/tools/docs.ts`)

**Input**

| Field | Type | Required | Default | Notes |
|-------|------|----------|---------|-------|
| `document_id` | string | yes | — | From Docs URL path |
| `content` | string | yes | — | Text/markdown to append |
| `add_timestamp` | boolean | no | `false` | Prepend ISO + local timestamp |
| `add_newline` | boolean | no | `true` | Start on a new line |

**Behavior**

1. `documents.get` → title + body content.
2. Resolve insert index as `lastStructuralElement.endIndex - 1` (Docs API convention).
3. Compose append text (optional newline + timestamp + content).
4. `documents.batchUpdate` with `insertText` at that index.
5. Return title, URL, characters appended, insert index.

### 6.7 Transports

#### Stdio (`src/transports/stdio.ts`)

- `StdioServerTransport` from the MCP SDK.
- Used by Cursor / Claude Desktop local MCP process configs.
- Logs only to stderr/file.

#### HTTP (`src/transports/http.ts` + `src/app.ts`)

| Route | Protocol | Role |
|-------|----------|------|
| `POST/GET/DELETE /mcp` | Streamable HTTP (2025-03-26+) | Primary remote transport |
| `GET /sse` | Legacy SSE | Older MCP clients (**Railway / local only**) |
| `POST /messages?sessionId=` | Legacy SSE posts | Paired with `/sse` |
| `GET /health` | — | Liveness (no auth) |
| `GET /ready` | — | Readiness (no auth) |

- Optional `Authorization: Bearer <MCP_API_KEY>` on all non-health routes (required on public/cloud).
- **Stateful mode** (Railway / `npm run start:http`): in-memory session map capped at `MAX_SESSIONS`; graceful SIGINT/SIGTERM.
- **Stateless mode** (Vercel via `src/app.ts`): per-request transport + `enableJsonResponse`; `/sse` and `/messages` return `501`.

### 6.8 Logging & Errors

**Logger** (`src/lib/logger.ts`)

- Levels: `debug | info | warn | error`.
- Always writes JSON lines to `stderr`.
- Optional append to `logs/mcp-server.log`.
- Redacts keys matching secret/token/password/api-key/refresh.

**Errors** (`src/lib/errors.ts`)

- `successResult` / `errorResult` MCP content helpers.
- `toToolError` maps:
  - Zod → invalid arguments
  - 401 / `invalid_grant` → re-run `npm run auth`
  - 403 / 404 / 429 → actionable messages
  - Network codes → connectivity guidance

### 6.9 Auth Setup Script (`scripts/auth-setup.ts`)

One-time CLI (`npm run auth`):

1. Require `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`.
2. Start temporary HTTP server on the redirect URI port.
3. Open browser to Google consent URL with offline access + required scopes.
4. Exchange `code` for tokens.
5. Persist `token.json` and print `GOOGLE_REFRESH_TOKEN` for `.env`.

---

## 7. Sequence Diagrams

### 7.1 Stdio tool call

```
Client                MCP (stdio)           Tool Handler         Google API
  |                        |                      |                    |
  |-- tools/call --------->|                      |                    |
  |                        |-- validate (Zod) --->|                    |
  |                        |                      |-- API request ---->|
  |                        |                      |<-- response -------|
  |                        |<-- CallToolResult ---|                    |
  |<-- JSON-RPC result ----|                      |                    |
```

### 7.2 Streamable HTTP session

```
Client                  Express /mcp              McpServer
  |                          |                        |
  |-- POST initialize ------>|                        |
  |                          |-- new transport ------->|
  |                          |-- connect ------------->|
  |<- session id header -----|                        |
  |-- POST tools/call ------>|-- handleRequest ------->|
  |<- tool result -----------|                        |
```

### 7.3 OAuth setup

```
Developer    auth-setup.ts     Browser      Google OAuth
    |              |              |               |
    |-- npm run auth ------------>|               |
    |              |-- open URL ->|               |
    |              |              |-- consent --->|
    |              |<-- redirect with code -------|
    |              |-- exchange code ------------>|
    |              |<-- refresh_token ------------|
    |<-- token.json + print token -|               |
```

---

## 8. Configuration Model

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GOOGLE_CLIENT_ID` | yes* | — | OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | yes* | — | OAuth client secret |
| `GOOGLE_REDIRECT_URI` | no | `http://localhost:3001/oauth2callback` | Must match Google Console |
| `GOOGLE_REFRESH_TOKEN` | yes* | from `token.json` | Long-lived refresh token |
| `PORT` | no | `3000` | HTTP listen port |
| `HOST` | no | `127.0.0.1` locally; `0.0.0.0` on Railway/Vercel/PaaS if unset | HTTP bind address (listen path) |
| `MCP_API_KEY` | yes when HTTP is public / serverless | — | Bearer token for HTTP |
| `MCP_TRANSPORT` | no | `stdio` locally; `http` on Railway/Vercel/PaaS if unset | `stdio` or `http` |
| `LOG_LEVEL` | no | `info` | Log verbosity |
| `MAIL_PROVIDER` | no | `gmail` | `gmail` or `smtp` |
| `SMTP_*` | if smtp | — | Host/user/pass/etc. |

\*Required for normal server start (Google Docs always needs OAuth; Gmail needs it unless SMTP-only mail — Docs still needs Google).

CLI overrides: `--transport stdio|http`, `--stdio`, `--http`.

---

## 9. Security Considerations

1. Never log tokens, secrets, or full Authorization headers.
2. Prefer binding HTTP to `127.0.0.1` unless intentionally exposing remotely.
3. Set `MCP_API_KEY` whenever the HTTP transport is reachable beyond localhost.
4. Keep `.env`, `token.json`, and `credentials.json` out of version control.
5. Use least-privilege Google scopes (`gmail.send`, `documents` only).
6. Refresh tokens may be revoked; surface clear re-auth instructions on 401.

---

## 10. Client Integration Targets

Documented in `README.md` with copy-paste configs for:

1. **Cursor** — `.cursor/mcp.json` stdio command pointing at `node dist/index.js`.
2. **Claude Desktop** — `claude_desktop_config.json` mcpServers entry.
3. **Custom / remote agents** — Streamable HTTP `http://host:port/mcp` or legacy SSE `http://host:port/sse`, with optional Bearer key.

---

## 11. Build & Runtime

```bash
npm install
npm run build          # tsc → dist/
npm run auth           # one-time OAuth
npm start              # stdio (default)
npm run start:http     # HTTP/SSE on PORT
```

Node entry is ESM (`"type": "module"`). Source lives in `src/`; compiled output in `dist/`.

---

## 12. Testing Strategy (manual / smoke)

1. `npm run build` succeeds with no TypeScript errors.
2. Stdio start without credentials fails on stderr with clear missing-config message (no stdout pollution).
3. After `npm run auth`, `send_email` and `append_to_google_doc` succeed against a real Google account.
4. HTTP `/health` returns 200; `/mcp` initialize works with optional API key.
5. Invalid tool args return Zod-driven `isError` content.

---

## 13. Non-Goals

- Full inbox / Docs search / Drive file management.
- Multi-tenant OAuth for end users (server uses one configured account).
- Built-in UI beyond the OAuth callback page.

---

## 14. Implementation Mapping

| Spec requirement | Implementation |
|------------------|----------------|
| TypeScript + MCP SDK | `src/**`, `@modelcontextprotocol/sdk` |
| Zod validation | Tool input schemas in `email.ts` / `docs.ts` |
| Google OAuth + refresh | `auth/google.ts`, `scripts/auth-setup.ts`, `token.json` |
| SMTP fallback | `MAIL_PROVIDER=smtp` + nodemailer |
| Stdio transport | `transports/stdio.ts` |
| HTTP / SSE | `transports/http.ts` |
| Zero-pollution logs | `lib/logger.ts` → stderr/file only |
| `.env` / `.env.example` | Root templates |
| Client config snippets | `README.md` |
| Graceful tool errors | `lib/errors.ts` → `isError: true` |
