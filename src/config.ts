import { config as loadDotenv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { LogLevel } from "./lib/logger.js";

// Load .env without logging — stdout must stay clean for MCP stdio JSON-RPC
loadDotenv();

const logLevelSchema = z.enum(["debug", "info", "warn", "error"]);
const transportSchema = z.enum(["stdio", "http"]);
const mailProviderSchema = z.enum(["gmail", "smtp"]);

/** Treat blank env values as unset (dotenv leaves empty KEY= as ""). */
const optionalNonEmpty = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).optional(),
);

const envSchema = z.object({
  GOOGLE_CLIENT_ID: optionalNonEmpty,
  GOOGLE_CLIENT_SECRET: optionalNonEmpty,
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://localhost:3001/oauth2callback"),
  GOOGLE_REFRESH_TOKEN: optionalNonEmpty,
  PORT: z.coerce.number().int().positive().default(3000),
  /** Unset → loopback locally, `0.0.0.0` on Railway/Vercel/PaaS (see loadConfig). */
  HOST: optionalNonEmpty,
  MCP_API_KEY: optionalNonEmpty,
  /** Unset → `stdio` locally, `http` on Railway/Vercel/PaaS. */
  MCP_TRANSPORT: transportSchema.optional(),
  LOG_LEVEL: logLevelSchema.default("info"),
  MAIL_PROVIDER: mailProviderSchema.default("gmail"),
  SMTP_HOST: optionalNonEmpty,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  SMTP_USER: optionalNonEmpty,
  SMTP_PASS: optionalNonEmpty,
  SMTP_FROM: optionalNonEmpty,
});

export type AppConfig = Omit<
  z.infer<typeof envSchema>,
  "HOST" | "MCP_TRANSPORT"
> & {
  HOST: string;
  MCP_TRANSPORT: "stdio" | "http";
  googleRefreshToken?: string;
  LOG_LEVEL: LogLevel;
  /** Vercel / other serverless — use stateless HTTP, no file logs. */
  isServerless: boolean;
};

/** True when Vercel injects platform env vars. */
export function isVercelPlatform(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

/** True when Railway (or similar long-lived PaaS) injects platform env vars. */
export function isRailwayPlatform(): boolean {
  return Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_SERVICE_NAME ||
      process.env.RAILWAY_PROJECT_ID,
  );
}

/** True when Railway, Vercel, or similar PaaS injects platform env vars. */
export function isCloudPlatform(): boolean {
  return Boolean(
    isVercelPlatform() ||
      isRailwayPlatform() ||
      process.env.RENDER ||
      process.env.FLY_APP_NAME,
  );
}

/** Serverless hosts (Vercel Functions) — no durable in-memory sessions. */
export function isServerlessPlatform(): boolean {
  return isVercelPlatform();
}

export function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function readTokenFile(): string | undefined {
  const tokenPath = join(process.cwd(), "token.json");
  if (!existsSync(tokenPath)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(tokenPath, "utf8")) as {
      refresh_token?: string;
    };
    return raw.refresh_token || undefined;
  } catch {
    return undefined;
  }
}

function parseTransportFromArgv(): "stdio" | "http" | undefined {
  const args = process.argv.slice(2);
  const idx = args.findIndex((a) => a === "--transport" || a === "-t");
  if (idx >= 0 && args[idx + 1]) {
    const value = args[idx + 1];
    if (value === "stdio" || value === "http") return value;
  }
  if (args.includes("--http")) return "http";
  if (args.includes("--stdio")) return "stdio";
  return undefined;
}

export function loadConfig(options?: {
  requireGoogleAuth?: boolean;
  forAuthSetup?: boolean;
}): AppConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const data = parsed.data;
  const cloud = isCloudPlatform();
  const serverless = isServerlessPlatform();
  const argvTransport = parseTransportFromArgv();

  const host =
    data.HOST ?? (cloud ? "0.0.0.0" : "127.0.0.1");
  const transport: "stdio" | "http" =
    argvTransport ??
    data.MCP_TRANSPORT ??
    (cloud ? "http" : "stdio");

  const googleRefreshToken =
    data.GOOGLE_REFRESH_TOKEN || readTokenFile() || undefined;

  const requireGoogleAuth = options?.requireGoogleAuth !== false;
  const forAuthSetup = options?.forAuthSetup === true;

  if (forAuthSetup) {
    if (!data.GOOGLE_CLIENT_ID || !data.GOOGLE_CLIENT_SECRET) {
      throw new Error(
        "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required for `npm run auth`. " +
          "Copy .env.example to .env and fill in your OAuth client credentials.",
      );
    }
  } else if (requireGoogleAuth) {
    const missing: string[] = [];
    if (!data.GOOGLE_CLIENT_ID) missing.push("GOOGLE_CLIENT_ID");
    if (!data.GOOGLE_CLIENT_SECRET) missing.push("GOOGLE_CLIENT_SECRET");
    if (!googleRefreshToken) {
      missing.push(
        "GOOGLE_REFRESH_TOKEN (or token.json from `npm run auth`)",
      );
    }
    if (data.MAIL_PROVIDER === "smtp") {
      if (!data.SMTP_HOST) missing.push("SMTP_HOST");
      if (!data.SMTP_USER) missing.push("SMTP_USER");
      if (!data.SMTP_PASS) missing.push("SMTP_PASS");
    }

    // Docs tool still needs Google OAuth even if mail uses SMTP
    if (missing.length > 0 && data.MAIL_PROVIDER === "smtp") {
      const googleMissing = missing.filter(
        (m) => m.startsWith("GOOGLE") || m.includes("token"),
      );
      const smtpMissing = missing.filter((m) => m.startsWith("SMTP"));
      if (smtpMissing.length) {
        throw new Error(
          `SMTP mail provider is selected but missing: ${smtpMissing.join(", ")}`,
        );
      }
      if (googleMissing.length) {
        throw new Error(
          `Missing Google auth for Docs (and Gmail if used):\n  - ${googleMissing.join("\n  - ")}\n` +
            "Run `npm run auth` after configuring GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.",
        );
      }
    } else if (missing.length > 0) {
      throw new Error(
        `Missing required configuration:\n  - ${missing.join("\n  - ")}\n` +
          "Copy .env.example to .env, then run `npm run auth`.",
      );
    }
  }

  // Public HTTP (non-loopback bind or serverless) must use a bearer key
  if (
    transport === "http" &&
    (serverless || !isLoopbackHost(host)) &&
    !data.MCP_API_KEY &&
    !forAuthSetup
  ) {
    throw new Error(
      `MCP_API_KEY is required for public HTTP (HOST=${host}` +
        `${serverless ? ", serverless platform" : ""}). ` +
        "Set a strong secret in Railway/Vercel env vars and send " +
        "`Authorization: Bearer <MCP_API_KEY>` from clients.",
    );
  }

  return {
    ...data,
    HOST: host,
    MCP_TRANSPORT: transport,
    googleRefreshToken,
    isServerless: serverless,
  };
}

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/documents",
] as const;
