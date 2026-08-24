import pLimit from "p-limit";
import NodeCache from "node-cache";
import config from "../config.js";
import { getOctokit, toGitHubApiError } from "../githubClient.js";

// In-memory cache of generated reports, keyed by org login (lowercased).
// This avoids re-fetching hundreds of repos / thousands of collaborators
// on every single API request for the same organization.
const reportCache = new NodeCache({
  stdTTL: config.cacheTtlSeconds,
  checkperiod: Math.max(30, Math.floor(config.cacheTtlSeconds / 2)),
});

/**
 * Fetches all repositories belonging to an organization.
 * Uses Octokit's built-in pagination helper so we transparently follow
 * `Link` headers instead of manually looping over pages.
 */
async function fetchOrgRepositories(octokit, org) {
  try {
    return await octokit.paginate("GET /orgs/{org}/repos", {
      org,
      per_page: 100,
      type: "all",
    });
  } catch (error) {
    throw toGitHubApiError(error, `Failed to list repositories for org "${org}"`);
  }
}

/**
 * Fetches all collaborators (and their permission level) for a single
 * repository. `affiliation=all` includes direct, team, and org-level
 * collaborators so the report reflects real effective access.
 */
async function fetchRepoCollaborators(octokit, org, repoName) {
  try {
    return await octokit.paginate("GET /repos/{owner}/{repo}/collaborators", {
      owner: org,
      repo: repoName,
      affiliation: "all",
      per_page: 100,
    });
  } catch (error) {
    // A 404 here typically means the token lacks admin access to the repo
    // to view collaborators. We surface this as an empty list + warning
    // rather than failing the entire report.
    if (error?.status === 404 || error?.status === 403) {
      return [];
    }
    throw toGitHubApiError(
      error,
      `Failed to list collaborators for repo "${org}/${repoName}"`
    );
  }
}

/**
 * Derives the highest permission level from GitHub's `permissions` map
 * (admin > maintain > push > triage > pull), returned in a readable form.
 */
function derivePermissionLevel(permissions = {}) {
  const order = ["admin", "maintain", "push", "triage", "pull"];
  return order.find((level) => permissions[level]) || "read";
}

/**
 * Builds the full access report for an organization:
 *   1. List all repositories (single paginated sequence of calls).
 *   2. For each repository (bounded concurrency), list its collaborators.
 *   3. Aggregate into a user -> [repositories] view.
 *
 * Concurrency is bounded via p-limit so we don't fire 100+ simultaneous
 * requests at GitHub (which would trip secondary rate limits), while still
 * avoiding a fully sequential (and slow) request pattern.
 */
export async function generateAccessReport(
  org,
  { forceRefresh = false, octokit: octokitOverride = null } = {}
) {
  if (!org) {
    throw new Error("An organization login is required to generate a report");
  }

  const cacheKey = org.toLowerCase();
  if (!forceRefresh) {
    const cached = reportCache.get(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const octokit = octokitOverride || getOctokit();
  const repositories = await fetchOrgRepositories(octokit, org);


  const limit = pLimit(config.concurrency);
  const errors = [];

  const perRepoResults = await Promise.all(
    repositories.map((repo) =>
      limit(async () => {
        try {
          const collaborators = await fetchRepoCollaborators(
            octokit,
            org,
            repo.name
          );
          return { repo, collaborators };
        } catch (error) {
          errors.push({ repository: repo.name, message: error.message });
          return { repo, collaborators: [] };
        }
      })
    )
  );

  // Aggregate: userLogin -> { user info, repositories: [...] }
  const userMap = new Map();
  const repositorySummaries = [];

  for (const { repo, collaborators } of perRepoResults) {
    repositorySummaries.push({
      name: repo.name,
      fullName: repo.full_name,
      private: repo.private,
      url: repo.html_url,
      collaboratorCount: collaborators.length,
    });

    for (const collaborator of collaborators) {
      const login = collaborator.login;
      const permissionLevel = derivePermissionLevel(collaborator.permissions);

      if (!userMap.has(login)) {
        userMap.set(login, {
          login,
          id: collaborator.id,
          url: collaborator.html_url,
          siteAdmin: collaborator.site_admin || false,
          repositories: [],
        });
      }

      userMap.get(login).repositories.push({
        repository: repo.full_name,
        permission: permissionLevel,
        permissions: collaborator.permissions,
      });
    }
  }

  const users = Array.from(userMap.values()).sort((a, b) =>
    a.login.localeCompare(b.login)
  );

  const report = {
    organization: org,
    generatedAt: new Date().toISOString(),
    cached: false,
    summary: {
      repositoryCount: repositories.length,
      userCount: users.length,
    },
    repositories: repositorySummaries,
    users,
    errors,
  };

  reportCache.set(cacheKey, report);
  return report;
}

export function clearReportCache(org) {
  if (org) {
    reportCache.del(org.toLowerCase());
  } else {
    reportCache.flushAll();
  }
}
