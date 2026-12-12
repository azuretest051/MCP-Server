import { randomUUID } from "node:crypto";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type { AppConfig } from "../config.js";
import {
  createMcpServer,
  invokeToolByName,
  SERVER_NAME,
  SERVER_VERSION,
} from "../server.js";
import { logger } from "../lib/logger.js";

const MAX_SESSIONS = 100;

export type HttpSessionMode = "stateful" | "stateless";

export interface CreateHttpAppOptions {
  /**
   * `stateful` — in-memory sessions (local `npm run start:http`).
   * `stateless` — per-request transport (Vercel); JSON responses, no SSE.
   */
  sessionMode?: HttpSessionMode;
}

type SessionTransport = StreamableHTTPServerTransport | SSEServerTransport;

function apiKeyMiddleware(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!config.MCP_API_KEY) {
      next();
      return;
    }

    // Health checks remain public
    if (req.path === "/health" || req.path === "/ready") {
      next();
      return;
    }

    const header = req.headers.authorization;
    const expected = `Bearer ${config.MCP_API_KEY}`;
    if (header !== expected) {
      logger.warn("HTTP auth rejected", {
        path: req.path,
        method: req.method,
      });
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      });
      return;
    }
    next();
  };
}

/**
 * Build the Express app used by local HTTP (`listen`) and Vercel (default export).
 */
export function createHttpApp(
  config: AppConfig,
  options: CreateHttpAppOptions = {},
): Express {
  const sessionMode: HttpSessionMode =
    options.sessionMode ?? (config.isServerless ? "stateless" : "stateful");

  const app = express();
  // PaaS platforms terminate TLS at a reverse proxy
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "4mb" }));
  app.use(apiKeyMiddleware(config));

  const sessions = new Map<string, SessionTransport>();

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      name: SERVER_NAME,
      version: SERVER_VERSION,
      sessionMode,
      platform: config.isServerless ? "serverless" : "long-lived",
    });
  });

  app.get("/ready", (_req, res) => {
    const ready = Boolean(
      config.googleRefreshToken || config.MAIL_PROVIDER === "smtp",
    );
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      hasRefreshToken: Boolean(config.googleRefreshToken),
      mailProvider: config.MAIL_PROVIDER,
      sessionMode,
    });
  });

  /**
   * Lightweight JSON bridge for AI agents (GROWW_MCP_INVOKE).
   * Body: { "server"?: string, "tool": string, "arguments": object }
   * Returns a flat JSON object (parses MCP text content when possible).
   */
  app.post("/invoke", async (req, res) => {
    try {
      const tool =
        typeof req.body?.tool === "string" ? req.body.tool.trim() : "";
      const args =
        req.body?.arguments && typeof req.body.arguments === "object"
          ? req.body.arguments
          : {};
      if (!tool) {
        res.status(400).json({ error: "Missing tool name" });
        return;
      }

      logger.info("HTTP /invoke", {
        server: req.body?.server ?? null,
        tool,
      });
      const result = await invokeToolByName(config, tool, args);
      if (result.isError) {
        const message =
          result.content
            ?.map((c) => ("text" in c ? c.text : ""))
            .filter(Boolean)
            .join("\n") || "Tool failed";
        res.status(400).json({ error: message, tool });
        return;
      }

      const text = result.content
        ?.map((c) => ("text" in c ? c.text : ""))
        .filter(Boolean)
        .join("\n");
      let payload: unknown = { ok: true, tool, raw: text };
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = { ok: true, tool, text };
        }
      }
      res.json(payload);
    } catch (error) {
      logger.error("Error handling /invoke", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Streamable HTTP (protocol 2025-03-26 / 2025-11-25)
  // ---------------------------------------------------------------------------
  if (sessionMode === "stateless") {
    app.all("/mcp", async (req, res) => {
      try {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const server = createMcpServer(config);
        await server.connect(transport);
        try {
          await transport.handleRequest(req, res, req.body);
        } finally {
          await transport.close().catch(() => undefined);
        }
      } catch (error) {
        logger.error("Error handling /mcp request (stateless)", error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        }
      }
    });

    // Long-lived SSE is not viable on serverless (timeouts + no sticky memory)
    app.get("/sse", (_req, res) => {
      res.status(501).json({
        error:
          "Legacy SSE is not supported on Vercel. Use Streamable HTTP POST /mcp, or run locally with `npm run start:http` for /sse.",
      });
    });
    app.post("/messages", (_req, res) => {
      res.status(501).json({
        error:
          "Legacy SSE is not supported on Vercel. Use Streamable HTTP POST /mcp, or run locally with `npm run start:http` for /sse.",
      });
    });
  } else {
    app.all("/mcp", async (req, res) => {
      try {
        const sessionId = req.headers["mcp-session-id"] as string | undefined;
        let transport: StreamableHTTPServerTransport;

        if (sessionId && sessions.has(sessionId)) {
          const existing = sessions.get(sessionId)!;
          if (!(existing instanceof StreamableHTTPServerTransport)) {
            res.status(400).json({
              jsonrpc: "2.0",
              error: {
                code: -32000,
                message:
                  "Bad Request: Session exists but uses a different transport protocol",
              },
              id: null,
            });
            return;
          }
          transport = existing;
        } else if (
          !sessionId &&
          req.method === "POST" &&
          isInitializeRequest(req.body)
        ) {
          if (sessions.size >= MAX_SESSIONS) {
            res.status(503).json({
              jsonrpc: "2.0",
              error: { code: -32000, message: "Too many open sessions" },
              id: null,
            });
            return;
          }

          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
              sessions.set(id, transport);
              logger.info("Streamable HTTP session initialized", {
                sessionId: id,
              });
            },
          });

          transport.onclose = () => {
            const id = transport.sessionId;
            if (id) {
              sessions.delete(id);
              logger.info("Streamable HTTP session closed", { sessionId: id });
            }
          };

          const server = createMcpServer(config);
          await server.connect(transport);
        } else if (sessionId) {
          res.status(404).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: "Session not found" },
            id: null,
          });
          return;
        } else {
          res.status(400).json({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Bad Request: No valid session ID provided",
            },
            id: null,
          });
          return;
        }

        await transport.handleRequest(req, res, req.body);
      } catch (error) {
        logger.error("Error handling /mcp request", error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        }
      }
    });

    // ---------------------------------------------------------------------------
    // Legacy HTTP + SSE (protocol 2024-11-05) — /sse + /messages
    // ---------------------------------------------------------------------------
    app.get("/sse", async (_req, res) => {
      try {
        if (sessions.size >= MAX_SESSIONS) {
          res.status(503).send("Too many open sessions");
          return;
        }

        const transport = new SSEServerTransport("/messages", res);
        sessions.set(transport.sessionId, transport);
        logger.info("SSE session established", {
          sessionId: transport.sessionId,
        });

        transport.onclose = () => {
          sessions.delete(transport.sessionId);
          logger.info("SSE session closed", { sessionId: transport.sessionId });
        };

        const server = createMcpServer(config);
        await server.connect(transport);
      } catch (error) {
        logger.error("Error establishing SSE stream", error);
        if (!res.headersSent) {
          res.status(500).send("Error establishing SSE stream");
        }
      }
    });

    app.post("/messages", async (req, res) => {
      const sessionId = req.query.sessionId as string | undefined;
      if (!sessionId) {
        res.status(400).send("Missing sessionId parameter");
        return;
      }

      const existing = sessions.get(sessionId);
      if (!(existing instanceof SSEServerTransport)) {
        res.status(400).json({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message:
              "Bad Request: Session missing or uses a different transport protocol",
          },
          id: null,
        });
        return;
      }

      try {
        await existing.handlePostMessage(req, res, req.body);
      } catch (error) {
        logger.error("Error handling /messages", error);
        if (!res.headersSent) {
          res.status(500).send("Error handling request");
        }
      }
    });
  }

  // Expose for graceful shutdown in long-lived mode
  (app as Express & { __mcpSessions?: Map<string, SessionTransport> }).__mcpSessions =
    sessions;

  return app;
}

export async function startHttpTransport(config: AppConfig): Promise<void> {
  const app = createHttpApp(config, { sessionMode: "stateful" });
  const sessions =
    (app as Express & { __mcpSessions?: Map<string, SessionTransport> })
      .__mcpSessions ?? new Map();

  const host = config.HOST;
  const port = config.PORT;

  await new Promise<void>((resolve, reject) => {
    const httpServer = app.listen(port, host, (error?: Error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });

    const shutdown = async (signal: string) => {
      logger.info(`Received ${signal}, shutting down HTTP transport`);
      for (const [id, transport] of sessions) {
        try {
          await transport.close();
        } catch (error) {
          logger.error(`Error closing session ${id}`, error);
        }
        sessions.delete(id);
      }
      httpServer.close(() => {
        process.exit(0);
      });
    };

    process.once("SIGINT", () => void shutdown("SIGINT"));
    process.once("SIGTERM", () => void shutdown("SIGTERM"));
  });

  const apiKeyNote = config.MCP_API_KEY
    ? "API key auth enabled (Authorization: Bearer <MCP_API_KEY>)"
    : "WARNING: MCP_API_KEY unset — HTTP endpoint is open (dev only)";

  logger.info("MCP HTTP server listening", {
    host,
    port,
    streamableHttp: `http://${host}:${port}/mcp`,
    sse: `http://${host}:${port}/sse`,
    health: `http://${host}:${port}/health`,
    auth: apiKeyNote,
  });
}
