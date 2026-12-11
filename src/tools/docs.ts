import { z } from "zod";
import type { docs_v1 } from "googleapis";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { getDocsClient } from "../auth/google.js";
import { successResult, toToolError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

export const appendToGoogleDocInputSchema = {
  document_id: z
    .string()
    .min(1)
    .describe(
      "The unique ID of the Google Doc (from https://docs.google.com/document/d/<DOCUMENT_ID>/edit)",
    ),
  content: z
    .string()
    .min(1)
    .describe(
      "The text or markdown-formatted string to append to the document",
    ),
  add_timestamp: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "If true, prepends a formatted ISO/local timestamp header before the appended text",
    ),
  add_newline: z
    .boolean()
    .optional()
    .default(true)
    .describe("Ensures the appended content starts on a new paragraph/line"),
};

export const appendToGoogleDocSchema = z.object(appendToGoogleDocInputSchema);

export type AppendToGoogleDocInput = z.infer<typeof appendToGoogleDocSchema>;

export const APPEND_TO_GOOGLE_DOC_DESCRIPTION =
  "Appends text content to the end of an existing Google Document without overwriting existing content. " +
  "Use when the user wants to add notes, logs, or updates to a Google Doc. " +
  "Requires the document_id from the Docs URL. " +
  "Returns the document title, URL, and characters appended.";

/**
 * Google Docs body end index is the last structural element's endIndex.
 * Insertions must use endIndex - 1 (before the final newline of the segment).
 */
export function resolveEndIndex(
  bodyContent: docs_v1.Schema$StructuralElement[] | undefined,
): number {
  if (!bodyContent?.length) {
    return 1;
  }
  const last = bodyContent[bodyContent.length - 1];
  const endIndex = last?.endIndex;
  if (typeof endIndex !== "number" || endIndex < 2) {
    return 1;
  }
  return endIndex - 1;
}

export function composeAppendText(input: AppendToGoogleDocInput): string {
  const parts: string[] = [];
  if (input.add_newline) {
    parts.push("\n");
  }
  if (input.add_timestamp) {
    const now = new Date();
    parts.push(`[${now.toISOString()} / ${now.toLocaleString()}]\n`);
  }
  parts.push(input.content);
  return parts.join("");
}

export async function handleAppendToGoogleDoc(
  args: unknown,
): Promise<CallToolResult> {
  const started = Date.now();
  try {
    const input = appendToGoogleDocSchema.parse(args);
    logger.info("append_to_google_doc invoked", {
      documentId: input.document_id,
      contentLength: input.content.length,
      addTimestamp: Boolean(input.add_timestamp),
      addNewline: input.add_newline !== false,
    });

    const docs = getDocsClient();
    const doc = await docs.documents.get({
      documentId: input.document_id,
    });

    const title = doc.data.title ?? "(untitled)";
    const endIndex = resolveEndIndex(doc.data.body?.content);
    const text = composeAppendText(input);

    await docs.documents.batchUpdate({
      documentId: input.document_id,
      requestBody: {
        requests: [
          {
            insertText: {
              location: { index: endIndex },
              text,
            },
          },
        ],
      },
    });

    const url = `https://docs.google.com/document/d/${input.document_id}/edit`;
    const result = successResult({
      ok: true,
      title,
      documentId: input.document_id,
      url,
      charactersAppended: text.length,
      insertIndex: endIndex,
    });

    logger.info("append_to_google_doc completed", {
      documentId: input.document_id,
      charactersAppended: text.length,
      latencyMs: Date.now() - started,
    });
    return result;
  } catch (error) {
    logger.info("append_to_google_doc failed", {
      latencyMs: Date.now() - started,
    });
    return toToolError(error, "append_to_google_doc");
  }
}
