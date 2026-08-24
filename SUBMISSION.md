# GitHub Organization Access Report — Submission

**Public repository:** https://github.com/Kalcium007/github-access-report-service

---

## 1. Problem Statement (recap)

Build a service that connects to GitHub and generates a report showing
which users have access to which repositories within a given
organization. The service must authenticate with GitHub, retrieve the
relevant data, and expose an API endpoint that returns a structured
access report — designed to work efficiently for organizations with
100+ repositories and 1000+ users with access.

## 2. Solution Overview

The solution is a Node.js/Express service (`github-access-report-service`)
with the following components:

- **`src/config.js`** — centralizes all environment-based configuration
  (auth type, token/app credentials, concurrency, cache TTL).
- **`src/githubClient.js`** — creates a single authenticated Octokit
  instance (via Personal Access Token or GitHub App), and normalizes
  GitHub API errors.
- **`src/services/accessReportService.js`** — the core logic:
  1. Lists all repositories in the org (auto-paginated).
  2. Fetches collaborators (and permission level) for every repository,
     using bounded concurrency (`p-limit`, default 8 concurrent requests)
     rather than sequential or fully-parallel requests.
  3. Aggregates the results into a `user → [repositories + permission]`
     view.
  4. Caches the generated report in memory (configurable TTL) to avoid
     recomputing on every request.
- **`src/routes/accessReportRoutes.js`** + **`src/app.js`** — expose the
  report as a JSON REST API with centralized error handling.
- **`tests/`** — unit tests (Node's built-in test runner) that mock the
  GitHub API to verify the aggregation, permission-derivation, and
  caching logic without needing real credentials.

## 3. How to Run the Project

```bash
git clone https://github.com/Kalcium007/github-access-report-service.git
cd github-access-report-service
npm install
copy .env.example .env      # (or `cp` on macOS/Linux)
# edit .env and set GITHUB_TOKEN (see section 4 below)
npm start
```

The server logs:
```
GitHub access report service listening on port 3000
```

Run the test suite (no GitHub credentials required, GitHub is mocked):
```bash
npm test
```

## 4. How Authentication Is Configured

Two authentication mechanisms are supported, selected via the
`GITHUB_AUTH_TYPE` environment variable:

**Option A — Personal Access Token (`GITHUB_AUTH_TYPE=token`)**
```
GITHUB_AUTH_TYPE=token
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```
Create the token at GitHub → Settings → Developer settings → Personal
access tokens, with at least `read:org` and `repo` scopes. Note: listing
collaborators on a specific repository requires the token owner to have
push/admin access to that repo (a GitHub API restriction) — repos the
token can't see collaborators for are still included in the report with
0 collaborators rather than causing a failure.

**Option B — GitHub App (`GITHUB_AUTH_TYPE=app`)** — recommended for
production at scale, since a GitHub App installation gets its own,
higher rate limit and isn't tied to one person's account:
```
GITHUB_AUTH_TYPE=app
GITHUB_APP_ID=123456
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n"
GITHUB_APP_INSTALLATION_ID=987654
```

Other tunables: `GITHUB_ORG` (default org), `GITHUB_CONCURRENCY` (default
8), `CACHE_TTL_SECONDS` (default 300).

## 5. How to Call the API Endpoint

**Health check**
```
GET /health
```

**Access report for a specific organization**
```
GET /api/organizations/:org/access-report
```
```bash
curl http://localhost:3000/api/organizations/my-org/access-report
```
Add `?refresh=true` to force-bypass the cache.

**Access report for the default org** (`GITHUB_ORG` env var)
```bash
curl http://localhost:3000/api/access-report
```

**Invalidate the cache for an org**
```bash
curl -X DELETE http://localhost:3000/api/organizations/my-org/access-report/cache
```

**Example response shape:**
```json
{
  "organization": "my-org",
  "generatedAt": "2026-08-24T07:00:00.000Z",
  "cached": false,
  "summary": { "repositoryCount": 132, "userCount": 1042 },
  "repositories": [
    { "name": "billing-service", "fullName": "my-org/billing-service",
      "private": true, "url": "...", "collaboratorCount": 6 }
  ],
  "users": [
    { "login": "alice", "id": 12345, "url": "...", "siteAdmin": false,
      "repositories": [
        { "repository": "my-org/billing-service", "permission": "admin",
          "permissions": { "admin": true, "maintain": true, "push": true, "triage": true, "pull": true } }
      ] }
  ],
  "errors": []
}
```

### Live verification performed

The endpoint was exercised end-to-end against the real GitHub API
(`GET /api/organizations/octokit/access-report`) using a personal access
token, confirming:
- Successful authentication
- Correct pagination across all 71 repositories in that org
- Bounded-concurrency collaborator fetching completing without errors
- The second identical request being served from cache (`"cached": true`)

## 6. Assumptions & Design Decisions

- **"Access" = collaborator with a resolved permission level.** The
  report is built from `GET /repos/{owner}/{repo}/collaborators` with
  `affiliation=all`, which includes direct, team-based, and org-level
  access — i.e. a user's effective access, not just direct grants.
  Team membership itself isn't broken out separately in this version.
- **In-memory caching**, not a persistent/shared store, was chosen to
  keep the deliverable self-contained and simple to run. In a real
  multi-instance production deployment this should be swapped for a
  shared cache (e.g. Redis) or a background job that persists the report,
  since a full org fetch at 1000+ users / 100+ repos scale takes
  non-trivial time and shouldn't be recomputed per instance.
- **Bounded concurrency (`p-limit`, default 8)** avoids both the latency
  of fully sequential fetching and the risk of tripping GitHub's
  secondary rate limits from fully parallel fetching. Configurable via
  `GITHUB_CONCURRENCY`.
- **Partial failures don't fail the whole report.** If collaborators for
  a specific repo can't be fetched (e.g. permission issues — observed
  directly during live testing), that repo is included with 0
  collaborators and an entry in the `errors` array, rather than failing
  the whole request.
- **Both PAT and GitHub App auth were implemented** — PAT for the
  simplest possible evaluation/setup, GitHub App as the more correct
  choice for a real production integration at this scale (independent
  rate limits, no dependency on one user's account).
- Custom retry/backoff logic wasn't built from scratch; Octokit already
  surfaces GitHub's standard rate-limit errors. Adding
  `@octokit/plugin-retry` / `@octokit/plugin-throttling` would be a
  natural next hardening step for production.

---

*Prepared for submission — copy/paste this document into a Google Doc,
share the link with "Anyone with the link can view" access, and submit
alongside the public GitHub repository link above.*
