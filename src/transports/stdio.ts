import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { AppConfig } from "../config.js";
import { createMcpServer } from "../server.js";
import { logger } from "../lib/logger.js";

export async function startStdioTransport(config: AppConfig): Promise<void> {
  const server = createMcpServer(config);
  const transport = new StdioServerTransport();

  logger.info("Starting MCP server (stdio transport)", {
    name: "universal-productivity-mcp",
    node: process.version,
  });

  await server.connect(transport);
  logger.info("MCP server connected on stdio");
}
