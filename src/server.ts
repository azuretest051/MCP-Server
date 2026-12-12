import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AppConfig } from "./config.js";
import {
  APPEND_TO_GOOGLE_DOC_DESCRIPTION,
  CREATE_DOCUMENT_DESCRIPTION,
  appendToGoogleDocInputSchema,
  createDocumentInputSchema,
  handleAppendToGoogleDoc,
  handleCreateDocument,
} from "./tools/docs.js";
import {
  CREATE_DRAFT_DESCRIPTION,
  SEND_EMAIL_DESCRIPTION,
  createDraftInputSchema,
  handleCreateDraft,
  handleSendEmail,
  sendEmailInputSchema,
} from "./tools/email.js";
import { errorResult } from "./lib/errors.js";
import { logger } from "./lib/logger.js";

export const SERVER_NAME = "universal-productivity-mcp";
export const SERVER_VERSION = "1.1.0";

/** Canonical + AI-Agent alias tool names. */
export const TOOL_ALIASES: Record<string, string> = {
  create_document: "create_document",
  docs_create: "create_document",
  create_doc: "create_document",
  append_to_google_doc: "append_to_google_doc",
  create_draft: "create_draft",
  gmail_create_draft: "create_draft",
  drafts_create: "create_draft",
  send_email: "send_email",
};

/**
 * Create a fresh MCP server instance with productivity tools registered.
 * A new instance is created per HTTP session so transports do not share state incorrectly.
 */
export function createMcpServer(config: AppConfig): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  server.registerTool(
    "create_document",
    {
      title: "Create Google Doc",
      description: CREATE_DOCUMENT_DESCRIPTION,
      inputSchema: createDocumentInputSchema,
      annotations: {
        title: "Create Google Doc",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      logger.debug("tool call: create_document");
      return handleCreateDocument(args);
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

  server.registerTool(
    "create_draft",
    {
      title: "Create Gmail Draft",
      description: CREATE_DRAFT_DESCRIPTION,
      inputSchema: createDraftInputSchema,
      annotations: {
        title: "Create Gmail Draft",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      logger.debug("tool call: create_draft");
      return handleCreateDraft(args);
    },
  );

  server.registerTool(
    "send_email",
    {
      title: "Send Email",
      description: SEND_EMAIL_DESCRIPTION,
      inputSchema: sendEmailInputSchema,
      annotations: {
        title: "Send Email",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      logger.debug("tool call: send_email");
      return handleSendEmail(args, config);
    },
  );

  return server;
}

/**
 * Dispatch a tool by canonical or alias name (used by POST /invoke bridge).
 */
export async function invokeToolByName(
  config: AppConfig,
  toolName: string,
  args: unknown,
): Promise<CallToolResult> {
  const canonical = TOOL_ALIASES[toolName] ?? toolName;
  switch (canonical) {
    case "create_document":
      return handleCreateDocument(args);
    case "append_to_google_doc":
      return handleAppendToGoogleDoc(args);
    case "create_draft":
      return handleCreateDraft(args);
    case "send_email":
      return handleSendEmail(args, config);
    default:
      return errorResult(
        `Unknown tool '${toolName}'. Known: ${Object.keys(TOOL_ALIASES).join(", ")}`,
      );
  }
}
