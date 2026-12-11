# Universal Productivity MCP Server

Production-ready **Model Context Protocol (MCP)** server that exposes:

| Tool | Description |
|------|-------------|
| `send_email` | Send email via Gmail API (or SMTP fallback) |
| `append_to_google_doc` | Append text to an existing Google Doc |

Supports **stdio** (Cursor, Claude Desktop) and **Streamable HTTP / SSE** (remote/custom agents).

Design details: [Doc/architecture.md](Doc/architecture.md) · Requirements: [Doc/problemStatement.md](Doc/problemStatement.md) · Deploy: [Doc/deployment-plan.md](Doc/deployment-plan.md)

---

## Prerequisites

- Node.js **20+**
- A Google Cloud project with **Gmail API** and **Google Docs API** enabled
- OAuth 2.0 Client ID (Desktop app or Web app) with redirect URI matching `GOOGLE_REDIRECT_URI`

---

## Setup

```bash
npm install
cp .env.example .env
# Edit .env: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET

npm run auth    # browser OAuth → writes token.json + prints refresh token
npm run build
```

Optional: paste `GOOGLE_REFRESH_TOKEN=...` into `.env`. If omitted, the server reads `token.json`.

---

## Run

```bash
# Local clients (Cursor / Claude Desktop) — default
npm start
# or
npm run start:stdio

# Remote / Streamable HTTP + legacy SSE
npm run start:http
```

HTTP endpoints (when `MCP_TRANSPORT=http` or `--http`):

| Path | Purpose |
|------|---------|
| `GET /health` | Liveness |
| `GET /ready` | Readiness |
| `/mcp` | Streamable HTTP (preferred) |
| `GET /sse` + `POST /messages` | Legacy SSE |

Set `MCP_API_KEY` and send `Authorization: Bearer <key>` for non-health routes.

---

## MCP Tools

### `send_email`

```json
{
  "to": "alex@example.com",
  "subject": "Hello",
  "body": "Plain text or HTML",
  "cc": ["team@example.com"],
  "is_html": false
}
```

### `append_to_google_doc`

```json
{
  "document_id": "DOCUMENT_ID_FROM_URL",
  "content": "Notes to append",
  "add_timestamp": true,
  "add_newline": true
}
```

---

## Client configuration

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "universal-productivity": {
      "command": "node",
      "args": ["C:/Projects/Project-M3-MCP Server/dist/index.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "your-client-id.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": "your-client-secret",
        "GOOGLE_REFRESH_TOKEN": "your-refresh-token"
      }
    }
  }
}
```

Use an absolute path to `dist/index.js`. Ensure `npm run build` has been run. Alternatively rely on a project `.env` / `token.json` in the server working directory by setting `cwd`:

```json
{
  "mcpServers": {
    "universal-productivity": {
      "command": "node",
      "args": ["dist/index.js"],
      "cwd": "C:/Projects/Project-M3-MCP Server"
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`  
Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "universal-productivity": {
      "command": "node",
      "args": ["C:/Projects/Project-M3-MCP Server/dist/index.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "your-client-id.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": "your-client-secret",
        "GOOGLE_REFRESH_TOKEN": "your-refresh-token"
      }
    }
  }
}
```

### Custom AI agents / OpenAI SDK (HTTP)

Start the server:

```bash
MCP_TRANSPORT=http MCP_API_KEY=dev-secret npm run start:http
```

Connect with a Streamable HTTP MCP client to:

```text
http://127.0.0.1:3000/mcp
```

Header (if `MCP_API_KEY` is set):

```http
Authorization: Bearer dev-secret
```

Legacy SSE clients:

```text
GET  http://127.0.0.1:3000/sse
POST http://127.0.0.1:3000/messages?sessionId=<id>
```

Example with the TypeScript MCP client (Streamable HTTP):

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport(
  new URL("http://127.0.0.1:3000/mcp"),
  {
    requestInit: {
      headers: { Authorization: "Bearer dev-secret" },
    },
  },
);

const client = new Client({ name: "demo", version: "1.0.0" });
await client.connect(transport);
const tools = await client.listTools();
```

---

## Deploy (Vercel or Railway)

Full steps: [Doc/deployment-plan.md](Doc/deployment-plan.md).

| Host | Entry | Notes |
|------|--------|--------|
| **Vercel** | `src/app.ts` + `vercel.json` | Stateless Streamable HTTP `/mcp` (legacy SSE → `501`) |
| **Railway** | `Dockerfile` + `railway.toml` | Stateful `/mcp` + legacy `/sse` |

Minimum env vars on either host:

```env
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REFRESH_TOKEN=...
MCP_API_KEY=<strong-random-secret>
```

`HOST` / `MCP_TRANSPORT` default to `0.0.0.0` and `http` when `VERCEL` or Railway platform env is present. After deploy, connect clients to `https://<your-domain>/mcp` with `Authorization: Bearer <MCP_API_KEY>`.

```bash
# Railway image smoke test
npm run docker:build
npm run docker:run

# Vercel local runtime (after vercel link + env)
npm run vercel:dev
```

---

## SMTP fallback

Set in `.env`:

```env
MAIL_PROVIDER=smtp
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=you@example.com
SMTP_PASS=app-password
SMTP_FROM=you@example.com
```

Google OAuth is still required for `append_to_google_doc`.

---

## Logging

- **stdio mode:** logs only to **stderr** and `logs/mcp-server.log` (never stdout).
- Adjust with `LOG_LEVEL=debug|info|warn|error`.

---

## Scripts

| Script | Action |
|--------|--------|
| `npm run build` | Compile TypeScript → `dist/` |
| `npm start` | Run compiled server (stdio default) |
| `npm run start:http` | Run with HTTP/SSE transport |
| `npm run auth` | One-time Google OAuth setup |
| `npm run dev` | Run `src/index.ts` via tsx |
