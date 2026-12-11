# Project Specification: Universal Productivity MCP Server

## 1. Objective & Context

Build a production-ready **Model Context Protocol (MCP) Server** that exposes two core productivity tools: **sending an email** and **appending content to a Google Doc**.

To ensure maximum compatibility across different AI clients—including **Cursor, Claude Desktop, OpenAI/ChatGPT integrations, Antigravity, and custom-built AI agents**—this server must support standard MCP transports: **Stdio** (for local CLI/desktop agent execution) and **Streamable HTTP / SSE** (for remote, web-based, or custom agent connections).

---

## 2. Tech Stack & Architecture

- **Language:** TypeScript (Node.js v20+) using `@modelcontextprotocol/sdk`
- **Validation:** Strict schema validation (Zod) for all tool inputs so LLMs receive clear, self-documenting parameter definitions.
- **Authentication:** Google OAuth 2.0 (Gmail API and Google Docs API via unified credentials / `token.json` refresh flow) **OR** Service Account / SMTP fallback options clearly documented.
- **Transport Layer:**
  - Primary: `stdio` transport for local MCP clients (Cursor, Claude Desktop).
  - Secondary: HTTP/SSE transport (via Express) so custom AI agents and cloud-hosted LLMs can connect remotely.

See [architecture.md](./architecture.md) for the detailed design.

---

## 3. Core Functional Requirements (MCP Tools)

### Tool 1: `send_email`

- **Description:** Sends an email to a specified recipient using the authenticated user's email account.
- **Input Schema:**
  - `to` (string, required): Validated email address of the recipient.
  - `subject` (string, required): Subject line of the email.
  - `body` (string, required): Plain text or HTML body content of the email.
  - `cc` (string[], optional): List of CC email addresses.
  - `is_html` (boolean, optional, default: `false`): Whether the body should be parsed as HTML.
- **Behavior & Output:**
  - Authenticates via Gmail API (`users.messages.send`) or configured SMTP client.
  - Returns a structured success message containing the `messageId` and confirmation details, or a descriptive, actionable error message if sending fails.

### Tool 2: `append_to_google_doc`

- **Description:** Appends text content to the end of an existing Google Document without overwriting existing content.
- **Input Schema:**
  - `document_id` (string, required): The unique ID of the Google Doc (from `https://docs.google.com/document/d/<DOCUMENT_ID>/edit`).
  - `content` (string, required): The text or markdown-formatted string to append.
  - `add_timestamp` (boolean, optional, default: `false`): If true, prepends a formatted ISO/local timestamp header.
  - `add_newline` (boolean, optional, default: `true`): Ensures the appended content starts on a new paragraph/line.
- **Behavior & Output:**
  - Fetches document metadata via Google Docs API (`documents.get`) to determine the current end index.
  - Executes `documents.batchUpdate` using an `InsertTextRequest` at the end index.
  - Returns the updated document title, document URL, and confirmation of characters appended.

---

## 4. Non-Functional & Universal Compatibility Requirements

1. **Zero-Pollution Logging:** In `stdio` mode, never write debug logs to `stdout`. All logs must go to `stderr` or a local log file.
2. **Environment Configuration:** Use a `.env` file (with a `.env.example` template) for Google OAuth, `PORT`, and optional `MCP_API_KEY`.
3. **Graceful Error Handling:** Catch API rate limits, network failures, and permission errors and return clean `isError: true` MCP tool responses.

---

## 5. Deliverables

1. Modular source code (server, transports, auth, tools).
2. Auth setup script (`npm run auth`).
3. README with Cursor, Claude Desktop, and custom agent connection snippets.
