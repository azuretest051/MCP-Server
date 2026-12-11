import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppConfig } from "./config.js";
import {
  APPEND_TO_GOOGLE_DOC_DESCRIPTION,
  appendToGoogleDocInputSchema,
  handleAppendToGoogleDoc,
} from "./tools/docs.js";
import {
  SEND_EMAIL_DESCRIPTION,
  handleSendEmail,
  sendEmailInputSchema,
} from "./tools/email.js";
import { logger } from "./lib/logger.js";

export const SERVER_NAME = "universal-productivity-mcp";
export const SERVER_VERSION = "1.0.0";

/**
 * Create a fresh MCP server instance with both productivity tools registered.
 * A new instance is created per HTTP session so transports do not share state incorrectly.
 */
export function createMcpServer(config: AppConfig): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  server.registerTool(
    "send_email",
    {
      title: "Send Email",
      description: SEND_EMAIL_DESCRIPTION,
      inputSchema: sendEmailInputSchema,
      annotations: {
        title: "Send Email",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      logger.debug("tool call: send_email");
      return handleSendEmail(args, config);
    },
  );

  server.registerTool(
    "append_to_google_doc",
    {
      title: "Append to Google Doc",
      description: APPEND_TO_GOOGLE_DOC_DESCRIPTION,
      inputSchema: appendToGoogleDocInputSchema,
      annotations: {
        title: "Append to Google Doc",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      logger.debug("tool call: append_to_google_doc");
      return handleAppendToGoogleDoc(args);
    },
  );

  return server;
}
