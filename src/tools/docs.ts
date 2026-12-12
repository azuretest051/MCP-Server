import { z } from "zod";
import type { docs_v1 } from "googleapis";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { getDocsClient } from "../auth/google.js";
import { errorResult, successResult, toToolError } from "../lib/errors.js";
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

export const createDocumentInputSchema = {
  title: z
    .string()
    .min(1)
    .describe("Title for the new Google Document"),
  content: z
    .string()
    .optional()
    .describe("Full document body (plain text or markdown-formatted)"),
  body: z
    .string()
    .optional()
    .describe("Alias for content (AI Agent / Docs MCP compatibility)"),
  text: z
    .string()
    .optional()
    .describe("Alias for content (AI Agent / Docs MCP compatibility)"),
};

export const createDocumentSchema = z
  .object(createDocumentInputSchema)
  .transform((input) => ({
    title: input.title,
    content: (input.content || input.body || input.text || "").trim()
      ? input.content || input.body || input.text || ""
      : "",
  }))
  .refine((input) => input.content.length > 0, {
    message: "One of content, body, or text is required",
  });

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;

export const CREATE_DOCUMENT_DESCRIPTION =
  "Creates a new Google Document with the given title and full body content. " +
  "Use for weekly pulses and other one-shot notes that need a fresh Doc. " +
  "Returns id/doc_id and url/doc_url.";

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

export async function handleCreateDocument(
  args: unknown,
): Promise<CallToolResult> {
  const started = Date.now();
  try {
    const input = createDocumentSchema.parse(args);
    logger.info("create_document invoked", {
      title: input.title,
      contentLength: input.content.length,
    });

    const docs = getDocsClient();
    const created = await docs.documents.create({
      requestBody: { title: input.title },
    });
    const documentId = created.data.documentId;
    if (!documentId) {
      return errorResult("Google Docs create returned no documentId");
    }

    if (input.content.trim()) {
      await docs.documents.batchUpdate({
        documentId,
        requestBody: {
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: input.content,
              },
            },
          ],
        },
      });
    }

    const url = `https://docs.google.com/document/d/${documentId}/edit`;
    const result = successResult({
      ok: true,
      id: documentId,
      doc_id: documentId,
      documentId,
      document_id: documentId,
      title: input.title,
      url,
      doc_url: url,
      charactersWritten: input.content.length,
    });

    logger.info("create_document completed", {
      documentId,
      charactersWritten: input.content.length,
      latencyMs: Date.now() - started,
    });
    return result;
  } catch (error) {
    logger.info("create_document failed", {
      latencyMs: Date.now() - started,
    });
    return toToolError(error, "create_document");
  }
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
