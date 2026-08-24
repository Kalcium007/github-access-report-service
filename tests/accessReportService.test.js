import test from "node:test";
import assert from "node:assert/strict";
import { generateAccessReport, clearReportCache } from "../src/services/accessReportService.js";

/**
 * Builds a fake Octokit instance whose `paginate` method returns
 * canned data depending on the route requested, so we can test the
 * aggregation logic without hitting the real GitHub API.
 */
function createFakeOctokit({ repos, collaboratorsByRepo }) {
  return {
    async paginate(route, params) {
      if (route === "GET /orgs/{org}/repos") {
        return repos;
      }
      if (route === "GET /repos/{owner}/{repo}/collaborators") {
        return collaboratorsByRepo[params.repo] || [];
      }
      throw new Error(`Unexpected route in fake octokit: ${route}`);
    },
  };
}

test("generateAccessReport aggregates users across repositories", async () => {
  clearReportCache();

  const repos = [
    { name: "repo-a", full_name: "acme/repo-a", private: false, html_url: "https://x/repo-a" },
    { name: "repo-b", full_name: "acme/repo-b", private: true, html_url: "https://x/repo-b" },
  ];

  const collaboratorsByRepo = {
    "repo-a": [
      { login: "alice", id: 1, permissions: { admin: true, push: true, pull: true } },
      { login: "bob", id: 2, permissions: { admin: false, push: true, pull: true } },
    ],
    "repo-b": [
      { login: "alice", id: 1, permissions: { admin: false, push: false, pull: true } },
    ],
  };

  const octokit = createFakeOctokit({ repos, collaboratorsByRepo });

  const report = await generateAccessReport("acme", { octokit, forceRefresh: true });

  assert.equal(report.organization, "acme");
  assert.equal(report.summary.repositoryCount, 2);
  assert.equal(report.summary.userCount, 2);

  const alice = report.users.find((u) => u.login === "alice");
  const bob = report.users.find((u) => u.login === "bob");

  assert.ok(alice, "alice should be present in report");
  assert.equal(alice.repositories.length, 2);
  assert.equal(
    alice.repositories.find((r) => r.repository === "acme/repo-a").permission,
    "admin"
  );
  assert.equal(
    alice.repositories.find((r) => r.repository === "acme/repo-b").permission,
    "pull"
  );

  assert.ok(bob, "bob should be present in report");
  assert.equal(bob.repositories.length, 1);
  assert.equal(bob.repositories[0].permission, "push");
});

test("generateAccessReport caches results until forceRefresh is used", async () => {
  clearReportCache();

  let callCount = 0;
  const repos = [{ name: "repo-a", full_name: "acme/repo-a", private: false, html_url: "x" }];
  const octokit = {
    async paginate(route) {
      callCount += 1;
      if (route === "GET /orgs/{org}/repos") return repos;
      return [];
    },
  };

  const first = await generateAccessReport("acme", { octokit, forceRefresh: true });
  assert.equal(first.cached, false);

  const second = await generateAccessReport("acme", { octokit });
  assert.equal(second.cached, true);

  // 2 calls total for the first (uncached) generation: repos + collaborators for 1 repo.
  // The second call should be served entirely from cache (no additional octokit calls).
  assert.equal(callCount, 2);
});

test("generateAccessReport throws when org is missing", async () => {
  await assert.rejects(() => generateAccessReport(undefined));
});
