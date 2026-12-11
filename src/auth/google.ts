import { google } from "googleapis";
import type { Auth, docs_v1, gmail_v1 } from "googleapis";
import type { AppConfig } from "../config.js";
import { logger } from "../lib/logger.js";

let oauth2Client: Auth.OAuth2Client | null = null;
let gmailClient: gmail_v1.Gmail | null = null;
let docsClient: docs_v1.Docs | null = null;

export function createOAuth2Client(config: AppConfig): Auth.OAuth2Client {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required");
  }

  const client = new google.auth.OAuth2(
    config.GOOGLE_CLIENT_ID,
    config.GOOGLE_CLIENT_SECRET,
    config.GOOGLE_REDIRECT_URI,
  );

  if (config.googleRefreshToken) {
    client.setCredentials({ refresh_token: config.googleRefreshToken });
  }

  client.on("tokens", (tokens) => {
    if (tokens.access_token) {
      logger.debug("Google access token refreshed");
    }
  });

  return client;
}

export function initGoogleAuth(config: AppConfig): Auth.OAuth2Client {
  oauth2Client = createOAuth2Client(config);
  gmailClient = null;
  docsClient = null;
  return oauth2Client;
}

export function getOAuth2Client(): Auth.OAuth2Client {
  if (!oauth2Client) {
    throw new Error(
      "Google auth has not been initialized. Call initGoogleAuth first.",
    );
  }
  return oauth2Client;
}

export function getGmailClient(): gmail_v1.Gmail {
  if (!gmailClient) {
    gmailClient = google.gmail({ version: "v1", auth: getOAuth2Client() });
  }
  return gmailClient;
}

export function getDocsClient(): docs_v1.Docs {
  if (!docsClient) {
    docsClient = google.docs({ version: "v1", auth: getOAuth2Client() });
  }
  return docsClient;
}
