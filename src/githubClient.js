import { Octokit } from "octokit";
import { createAppAuth } from "@octokit/auth-app";
import config from "./config.js";

/**
 * Creates and caches a single authenticated Octokit instance for the
 * lifetime of the process. Supports two authentication mechanisms:
 *
 *  - "token": a GitHub Personal Access Token (classic or fine-grained)
 *  - "app":   a GitHub App installation (recommended for orgs at scale,
 *             since Apps get their own higher rate limits and don't rely
 *             on a single user's credentials)
 */
let octokitInstance = null;

export function getOctokit() {
  if (octokitInstance) {
    return octokitInstance;
  }

  const { authType, token, app, baseUrl } = config.github;

  if (authType === "app") {
    octokitInstance = new Octokit({
      baseUrl,
      authStrategy: createAppAuth,
      auth: {
        appId: app.appId,
        privateKey: app.privateKey,
        installationId: app.installationId,
      },
    });
  } else {
    // Default: Personal Access Token authentication
    octokitInstance = new Octokit({
      baseUrl,
      auth: token,
    });
  }

  return octokitInstance;
}

/**
 * Wraps a GitHub REST API error into a normalized shape so upstream
 * callers (e.g. the Express error handler) can respond consistently.
 */
export class GitHubApiError extends Error {
  constructor(message, status, cause) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status || 500;
    this.cause = cause;
  }
}

export function toGitHubApiError(error, context) {
  const status = error?.status || 500;
  const message =
    error?.response?.data?.message ||
    error?.message ||
    "Unknown GitHub API error";
  return new GitHubApiError(`${context}: ${message}`, status, error);
}
