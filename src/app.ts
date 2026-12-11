/**
 * Vercel Express entrypoint (zero-config detection looks for src/app.ts).
 * Exports the HTTP app; does not call listen().
 *
 * Local CLI / Railway continue to use src/index.ts → startHttpTransport().
 */
import { loadConfig, isCloudPlatform } from "./config.js";
import { initGoogleAuth } from "./auth/google.js";
import { configureLogger } from "./lib/logger.js";
import { createHttpApp } from "./transports/http.js";

const config = loadConfig({ requireGoogleAuth: true });

configureLogger({
  level: config.LOG_LEVEL,
  file: !isCloudPlatform(),
});

initGoogleAuth(config);

const app = createHttpApp(config, { sessionMode: "stateless" });

export default app;
