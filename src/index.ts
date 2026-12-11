#!/usr/bin/env node
import { isCloudPlatform, loadConfig } from "./config.js";
import { initGoogleAuth } from "./auth/google.js";
import { configureLogger, logger } from "./lib/logger.js";
import { startStdioTransport } from "./transports/stdio.js";
import { startHttpTransport } from "./transports/http.js";

async function main(): Promise<void> {
  const config = loadConfig({ requireGoogleAuth: true });

  // Cloud filesystems are ephemeral — log to stderr only (Railway / Vercel log drain)
  configureLogger({
    level: config.LOG_LEVEL,
    file: !isCloudPlatform(),
  });

  initGoogleAuth(config);

  logger.info("Universal Productivity MCP Server starting", {
    transport: config.MCP_TRANSPORT,
    mailProvider: config.MAIL_PROVIDER,
    node: process.version,
  });

  if (config.MCP_TRANSPORT === "http") {
    await startHttpTransport(config);
  } else {
    await startStdioTransport(config);
  }
}

main().catch((error: unknown) => {
  // Always stderr — never stdout
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal: ${message}\n`);
  if (error instanceof Error && error.stack) {
    process.stderr.write(`${error.stack}\n`);
  }
  process.exit(1);
});
