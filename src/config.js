import "dotenv/config";

/**
 * Centralized application configuration.
 * All environment variables are read once here so the rest of the
 * codebase never touches `process.env` directly.
 */
function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const authType = (process.env.GITHUB_AUTH_TYPE || "token").toLowerCase();

const config = {
  port: Number(process.env.PORT) || 3000,

  github: {
    authType, // "token" | "app"
    // Personal Access Token auth (simplest, recommended for evaluation)
    token: process.env.GITHUB_TOKEN,
    // GitHub App auth (recommended for production use at scale)
    app: {
      appId: process.env.GITHUB_APP_ID,
      privateKey: process.env.GITHUB_APP_PRIVATE_KEY
        ? process.env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n")
        : undefined,
      installationId: process.env.GITHUB_APP_INSTALLATION_ID,
    },
    defaultOrg: process.env.GITHUB_ORG,
    baseUrl: process.env.GITHUB_API_BASE_URL || "https://api.github.com",
  },

  // How many concurrent requests we allow against the GitHub API at once.
  // Keeps us well under GitHub's secondary rate limits while still being
  // efficient for orgs with 100+ repos.
  concurrency: Number(process.env.GITHUB_CONCURRENCY) || 8,

  // How long (seconds) a generated access report is cached in memory before
  // it is recomputed from GitHub. Avoids recomputation on every request for
  // large orgs (1000+ users / 100+ repos).
  cacheTtlSeconds: Number(process.env.CACHE_TTL_SECONDS) || 300,
};

export function validateConfig() {
  if (config.github.authType === "token") {
    requireEnv("GITHUB_TOKEN");
  } else if (config.github.authType === "app") {
    requireEnv("GITHUB_APP_ID");
    requireEnv("GITHUB_APP_PRIVATE_KEY");
    requireEnv("GITHUB_APP_INSTALLATION_ID");
  } else {
    throw new Error(
      `Unsupported GITHUB_AUTH_TYPE "${config.github.authType}". Use "token" or "app".`
    );
  }
  return config;
}

export default config;
