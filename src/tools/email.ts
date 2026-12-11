import { z } from "zod";
import nodemailer from "nodemailer";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AppConfig } from "../config.js";
import { getGmailClient } from "../auth/google.js";
import {
  errorResult,
  successResult,
  toToolError,
} from "../lib/errors.js";
import { logger } from "../lib/logger.js";

export const sendEmailInputSchema = {
  to: z.email().describe("Validated email address of the recipient"),
  subject: z.string().min(1).describe("Subject line of the email"),
  body: z
    .string()
    .min(1)
    .describe("Plain text or HTML body content of the email"),
  cc: z
    .array(z.email())
    .optional()
    .describe("List of CC email addresses"),
  is_html: z
    .boolean()
    .optional()
    .default(false)
    .describe("Whether the body should be parsed as HTML"),
};

export const sendEmailSchema = z.object(sendEmailInputSchema);

export type SendEmailInput = z.infer<typeof sendEmailSchema>;

export const SEND_EMAIL_DESCRIPTION =
  "Sends an email to a specified recipient using the authenticated user's email account " +
  "(Gmail API by default, or SMTP when MAIL_PROVIDER=smtp). " +
  "Use this when the user asks to email someone. " +
  "Returns messageId and confirmation details on success.";

function buildMimeMessage(input: SendEmailInput, from?: string): string {
  const headers: string[] = [];
  if (from) {
    headers.push(`From: ${from}`);
  }
  headers.push(`To: ${input.to}`);
  if (input.cc?.length) {
    headers.push(`Cc: ${input.cc.join(", ")}`);
  }
  headers.push(`Subject: ${encodeSubject(input.subject)}`);
  headers.push("MIME-Version: 1.0");
  if (input.is_html) {
    headers.push('Content-Type: text/html; charset="UTF-8"');
  } else {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
  }
  return `${headers.join("\r\n")}\r\n\r\n${input.body}`;
}

function encodeSubject(subject: string): string {
  // RFC 2047 encode non-ASCII subjects
  if (/^[\x20-\x7E]*$/.test(subject)) {
    return subject;
  }
  return `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
}

function toBase64Url(raw: string): string {
  return Buffer.from(raw)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sendViaGmail(input: SendEmailInput): Promise<CallToolResult> {
  const gmail = getGmailClient();
  const mime = buildMimeMessage(input);
  const raw = toBase64Url(mime);

  const response = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw },
  });

  const messageId = response.data.id ?? "unknown";
  return successResult({
    ok: true,
    provider: "gmail",
    messageId,
    to: input.to,
    cc: input.cc ?? [],
    subject: input.subject,
    isHtml: Boolean(input.is_html),
  });
}

async function sendViaSmtp(
  input: SendEmailInput,
  config: AppConfig,
): Promise<CallToolResult> {
  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASS) {
    return errorResult(
      "SMTP provider selected but SMTP_HOST / SMTP_USER / SMTP_PASS are not configured.",
    );
  }

  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: Boolean(config.SMTP_SECURE),
    auth: {
      user: config.SMTP_USER,
      pass: config.SMTP_PASS,
    },
  });

  const info = await transporter.sendMail({
    from: config.SMTP_FROM || config.SMTP_USER,
    to: input.to,
    cc: input.cc?.join(", "),
    subject: input.subject,
    text: input.is_html ? undefined : input.body,
    html: input.is_html ? input.body : undefined,
  });

  return successResult({
    ok: true,
    provider: "smtp",
    messageId: info.messageId,
    to: input.to,
    cc: input.cc ?? [],
    subject: input.subject,
    isHtml: Boolean(input.is_html),
  });
}

export async function handleSendEmail(
  args: unknown,
  config: AppConfig,
): Promise<CallToolResult> {
  const started = Date.now();
  try {
    const input = sendEmailSchema.parse(args);
    logger.info("send_email invoked", {
      to: input.to,
      hasCc: Boolean(input.cc?.length),
      isHtml: Boolean(input.is_html),
      provider: config.MAIL_PROVIDER,
    });

    const result =
      config.MAIL_PROVIDER === "smtp"
        ? await sendViaSmtp(input, config)
        : await sendViaGmail(input);

    logger.info("send_email completed", {
      ok: !result.isError,
      latencyMs: Date.now() - started,
    });
    return result;
  } catch (error) {
    logger.info("send_email failed", { latencyMs: Date.now() - started });
    return toToolError(error, "send_email");
  }
}
