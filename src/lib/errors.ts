import { ZodError } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { logger } from "./logger.js";

export function successResult(payload: unknown): CallToolResult {
  const text =
    typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: "text", text }],
  };
}

export function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

export function formatZodError(error: ZodError): string {
  const details = error.issues
    .map((issue) => {
      const path = issue.path.length ? issue.path.join(".") : "(root)";
      return `- ${path}: ${issue.message}`;
    })
    .join("\n");
  return `Invalid tool arguments:\n${details}`;
}

/**
 * Map Google API / network / Zod errors to actionable MCP tool messages.
 * Full details are logged to stderr only.
 */
export function toToolError(error: unknown, context: string): CallToolResult {
  logger.error(`${context} failed`, error);

  if (error instanceof ZodError) {
    return errorResult(formatZodError(error));
  }

  const status = extractStatus(error);
  const message = extractMessage(error);
  const code = extractCode(error);

  if (
    status === 401 ||
    code === "invalid_grant" ||
    /invalid_grant|unauthorized|invalid credentials/i.test(message)
  ) {
    return errorResult(
      "Google authentication failed or the refresh token is expired/revoked. " +
        "Re-run `npm run auth` to obtain a new GOOGLE_REFRESH_TOKEN, then restart the server.",
    );
  }

  if (status === 403) {
    return errorResult(
      "Permission denied (HTTP 403). Ensure the OAuth scopes include gmail.send and/or documents, " +
        "and that the authenticated account can access the target resource. " +
        `Details: ${message}`,
    );
  }

  if (status === 404) {
    return errorResult(
      "Resource not found (HTTP 404). Check the document_id or recipient and try again. " +
        `Details: ${message}`,
    );
  }

  if (status === 429) {
    return errorResult(
      "Google API rate limit exceeded (HTTP 429). Wait briefly and retry. " +
        `Details: ${message}`,
    );
  }

  if (
    /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network|fetch failed/i.test(
      message,
    ) ||
    code === "ENOTFOUND" ||
    code === "ETIMEDOUT"
  ) {
    return errorResult(
      `Network error while calling Google APIs: ${message}. Check connectivity and retry.`,
    );
  }

  return errorResult(
    `${context} failed: ${message || "Unexpected error. Check server stderr logs for details."}`,
  );
}

function extractStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const e = error as Record<string, unknown>;
  if (typeof e.status === "number") return e.status;
  if (typeof e.code === "number") return e.code;
  const response = e.response as { status?: number } | undefined;
  if (response && typeof response.status === "number") return response.status;
  return undefined;
}

function extractCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const e = error as Record<string, unknown>;
  if (typeof e.code === "string") return e.code;
  const response = e.response as
    | { data?: { error?: string | { message?: string } } }
    | undefined;
  const dataError = response?.data?.error;
  if (typeof dataError === "string") return dataError;
  return undefined;
}

function extractMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const e = error as Record<string, unknown>;
    if (typeof e.message === "string") return e.message;
    const response = e.response as
      | { data?: { error?: string | { message?: string } } }
      | undefined;
    const dataError = response?.data?.error;
    if (typeof dataError === "string") return dataError;
    if (dataError && typeof dataError === "object" && dataError.message) {
      return dataError.message;
    }
  }
  return "Unknown error";
}
