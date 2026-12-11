/**
 * Zero-pollution logger: never writes to stdout (reserved for MCP JSON-RPC on stdio).
 * All output goes to stderr; optional file under logs/.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

let currentLevel: LogLevel = "info";
let logFilePath: string | null = null;

export function configureLogger(options: {
  level?: LogLevel;
  file?: boolean | string;
}): void {
  if (options.level) {
    currentLevel = options.level;
  }
  if (options.file) {
    const path =
      typeof options.file === "string"
        ? options.file
        : join(process.cwd(), "logs", "mcp-server.log");
    mkdirSync(dirname(path), { recursive: true });
    logFilePath = path;
  }
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[currentLevel];
}

function write(level: LogLevel, message: string, meta?: unknown): void {
  if (!shouldLog(level)) return;

  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    message,
  };
  if (meta !== undefined) {
    entry.meta = sanitizeMeta(meta);
  }

  const line = JSON.stringify(entry);
  process.stderr.write(line + "\n");

  if (logFilePath) {
    try {
      appendFileSync(logFilePath, line + "\n", "utf8");
    } catch {
      // Avoid recursive logging failures
    }
  }
}

function sanitizeMeta(meta: unknown): unknown {
  if (meta === null || meta === undefined) return meta;
  if (typeof meta !== "object") return meta;

  const sensitive = /secret|token|password|authorization|api[_-]?key|refresh/i;

  if (Array.isArray(meta)) {
    return meta.map(sanitizeMeta);
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta as Record<string, unknown>)) {
    if (sensitive.test(key)) {
      out[key] = "[redacted]";
    } else if (value instanceof Error) {
      out[key] = { name: value.name, message: value.message };
    } else if (typeof value === "object" && value !== null) {
      out[key] = sanitizeMeta(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export const logger = {
  debug: (message: string, meta?: unknown) => write("debug", message, meta),
  info: (message: string, meta?: unknown) => write("info", message, meta),
  warn: (message: string, meta?: unknown) => write("warn", message, meta),
  error: (message: string, meta?: unknown) => write("error", message, meta),
};
