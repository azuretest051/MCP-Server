#!/usr/bin/env node
/**
 * One-time Google OAuth flow.
 * Opens a browser, captures the redirect, writes token.json,
 * and prints GOOGLE_REFRESH_TOKEN for .env.
 */
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { URL } from "node:url";
import open from "open";
import { GOOGLE_SCOPES, loadConfig } from "../src/config.js";
import { createOAuth2Client } from "../src/auth/google.js";

async function main(): Promise<void> {
  const config = loadConfig({
    requireGoogleAuth: false,
    forAuthSetup: true,
  });

  const oauth2 = createOAuth2Client(config);
  const redirectUri = new URL(config.GOOGLE_REDIRECT_URI);
  const listenHost = redirectUri.hostname || "localhost";
  const listenPort = Number(redirectUri.port || "3001");
  const callbackPath = redirectUri.pathname || "/oauth2callback";

  const authUrl = oauth2.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [...GOOGLE_SCOPES],
  });

  console.log("\nUniversal Productivity MCP — Google OAuth setup\n");
  console.log("Scopes:");
  for (const scope of GOOGLE_SCOPES) {
    console.log(`  - ${scope}`);
  }
  console.log(`\nRedirect URI: ${config.GOOGLE_REDIRECT_URI}`);
  console.log("Opening browser for consent...\n");
  console.log("If the browser does not open, visit this URL manually:\n");
  console.log(authUrl);
  console.log("");

  const tokens = await new Promise<{
    access_token?: string | null;
    refresh_token?: string | null;
    expiry_date?: number | null;
    scope?: string | null;
    token_type?: string | null;
  }>((resolve, reject) => {
    const server = createServer(async (req, res) => {
      try {
        if (!req.url) {
          res.writeHead(400).end("Missing URL");
          return;
        }
        const reqUrl = new URL(req.url, `http://${listenHost}:${listenPort}`);
        if (reqUrl.pathname !== callbackPath) {
          res.writeHead(404).end("Not found");
          return;
        }

        const error = reqUrl.searchParams.get("error");
        if (error) {
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end(
            `<html><body><h1>OAuth error</h1><p>${error}</p></body></html>`,
          );
          server.close();
          reject(new Error(`OAuth error: ${error}`));
          return;
        }

        const code = reqUrl.searchParams.get("code");
        if (!code) {
          res.writeHead(400).end("Missing authorization code");
          return;
        }

        const { tokens: exchanged } = await oauth2.getToken(code);
        oauth2.setCredentials(exchanged);

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          "<html><body><h1>Authorization successful</h1>" +
            "<p>You can close this window and return to the terminal.</p>" +
            "</body></html>",
        );

        server.close();
        resolve(exchanged);
      } catch (err) {
        res.writeHead(500).end("Token exchange failed");
        server.close();
        reject(err);
      }
    });

    server.on("error", reject);
    server.listen(listenPort, listenHost, () => {
      void open(authUrl).catch(() => {
        console.warn(
          "Could not open browser automatically — use the URL printed above.",
        );
      });
    });

    // Safety timeout (10 minutes)
    setTimeout(
      () => {
        server.close();
        reject(new Error("Timed out waiting for OAuth callback"));
      },
      10 * 60 * 1000,
    ).unref();
  });

  if (!tokens.refresh_token) {
    throw new Error(
      "No refresh_token returned. Revoke prior app access at " +
        "https://myaccount.google.com/permissions and re-run with prompt=consent " +
        "(this script already requests consent).",
    );
  }

  const tokenPath = join(process.cwd(), "token.json");
  const payload = {
    refresh_token: tokens.refresh_token,
    access_token: tokens.access_token ?? undefined,
    expiry_date: tokens.expiry_date ?? undefined,
    scope: tokens.scope ?? GOOGLE_SCOPES.join(" "),
    token_type: tokens.token_type ?? "Bearer",
    obtained_at: new Date().toISOString(),
  };
  writeFileSync(tokenPath, JSON.stringify(payload, null, 2), "utf8");

  console.log(`Saved tokens to ${tokenPath}`);
  console.log("\nAdd this to your .env file:\n");
  console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
  console.log(
    "\nYou can also leave GOOGLE_REFRESH_TOKEN unset; the server reads token.json automatically.\n",
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Auth setup failed: ${message}`);
  process.exit(1);
});
