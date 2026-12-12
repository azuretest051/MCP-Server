#!/usr/bin/env node
/**
 * GROWW_MCP_INVOKE bridge for Project-M3-AiAgent-MCP.
 *
 * Reads one JSON object on stdin:
 *   { "server": "google-docs|gmail|...", "tool": "...", "arguments": {...} }
 * POSTs to MCP HTTP /invoke, prints one JSON object on stdout.
 *
 * Env:
 *   MCP_HTTP_URL  — e.g. https://mcpserver-01.vercel.app  (no trailing /mcp)
 *   MCP_API_KEY   — Bearer token (required when server enforces auth)
 */
import { stdin as input } from "node:process";

async function readStdin() {
  const chunks = [];
  for await (const chunk of input) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const raw = await readStdin();
if (!raw) {
  fail("agent-bridge: empty stdin (expected JSON tool call)");
}

let payload;
try {
  payload = JSON.parse(raw);
} catch (err) {
  fail(`agent-bridge: invalid JSON stdin: ${err.message}`);
}

const base = (process.env.MCP_HTTP_URL || "").replace(/\/+$/, "");
const apiKey = (process.env.MCP_API_KEY || "").trim();
if (!base) {
  fail("agent-bridge: set MCP_HTTP_URL to the MCP server origin");
}

const url = `${base}/invoke`;
const headers = {
  "Content-Type": "application/json",
  Accept: "application/json",
};
if (apiKey) {
  headers.Authorization = `Bearer ${apiKey}`;
}

const response = await fetch(url, {
  method: "POST",
  headers,
  body: JSON.stringify({
    server: payload.server,
    tool: payload.tool,
    arguments: payload.arguments ?? {},
  }),
});

const text = await response.text();
let body;
try {
  body = text ? JSON.parse(text) : {};
} catch {
  fail(
    `agent-bridge: non-JSON response (${response.status}): ${text.slice(0, 300)}`,
  );
}

if (!response.ok) {
  process.stdout.write(
    JSON.stringify({
      error: body.error || `HTTP ${response.status}`,
      status: response.status,
      details: body,
    }),
  );
  process.stdout.write("\n");
  process.exit(0);
}

process.stdout.write(JSON.stringify(body));
process.stdout.write("\n");
