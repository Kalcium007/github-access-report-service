# GitHub Organization Access Report Service

A small Node.js/Express service that authenticates with GitHub and generates
a report showing **which users have access to which repositories** within a
given GitHub organization, exposed via a JSON API endpoint.

## Features

- Secure authentication with GitHub via either a **Personal Access Token**
  or a **GitHub App installation**.
- Retrieves all repositories for an organization (paginated automatically).
- Retrieves collaborators (and their permission level) for every repository.
- Aggregates the data into a **user → repositories** access report.
- Designed to scale to **100+ repositories** and **1000+ users**:
  - Uses bounded concurrency (`p-limit`) instead of firing hundreds of
    simultaneous requests or looping fully sequentially.
  - Uses Octokit's built-in pagination so large result sets are fetched
    efficiently and correctly.
  - Caches generated reports in memory for a configurable TTL so repeated
    API calls don't re-fetch everything from GitHub every time.
- Clean separation of concerns: config, GitHub client, service layer,
  routes, and app wiring are all separate modules.
- Centralized error handling that maps GitHub API errors to sensible HTTP
  status codes.
- Unit tests for the core aggregation/report logic using Node's built-in
  test runner (no real GitHub calls made during tests — GitHub is mocked).

## Project Structure

```
.
├── server.js                        # Entry point — starts the HTTP server
├── src/
│   ├── app.js                       # Express app wiring + error handling
│   ├── config.js                    # Centralized env-based configuration
│   ├── githubClient.js              # Octokit instantiation + auth strategies
│   ├── routes/
│   │   └── accessReportRoutes.js    # API route definitions
│   └── services/
│       └── accessReportService.js   # Core logic: fetch + aggregate report
├── tests/
│   └── accessReportService.test.js  # Unit tests (GitHub calls are mocked)
├── .env.example                     # Sample environment configuration
└── package.json
```

## Requirements

- Node.js 18+ (uses native ESM; developed against Node 22)
- A GitHub account/token with access to the target organization

## Installation

```bash
npm install
```

## Configuration (Authentication)

Copy `.env.example` to `.env` and fill in the values:

```bash
copy .env.example .env   # Windows
# or: cp .env.example .env   (macOS/Linux)
```

This service supports **two** authentication mechanisms, selected via
`GITHUB_AUTH_TYPE`:

### Option A — Personal Access Token (simplest)

```
GITHUB_AUTH_TYPE=token
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Create a token at **GitHub → Settings → Developer settings → Personal
access tokens**. Minimum required scopes:

- `read:org` — to list organization repositories
- `repo` — to read collaborator/permission information on repos

> Note: listing collaborators for a repository requires the token owner to
> have **push/admin access** to that specific repository (this is a GitHub
> API restriction, not specific to this service). For a token belonging to
> a regular member/outside collaborator, repos they don't have elevated
> access to will show up in the report with 0 collaborators — this is
> handled gracefully (see "Assumptions" below) rather than failing the
> whole report.

### Option B — GitHub App installation (recommended for production/scale)

```
GITHUB_AUTH_TYPE=app
GITHUB_APP_ID=123456
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n"
GITHUB_APP_INSTALLATION_ID=987654
```

Create a GitHub App under the organization, grant it **Repository
permissions → Administration: Read-only** (to list collaborators) and
**Metadata: Read-only**, then install it on the organization. GitHub Apps
get independent, higher rate limits than a single user's PAT, which is
preferable at scale (1000+ users / 100+ repos).

> The private key can be provided with literal `\n` sequences (as shown
> above) — the app automatically converts them to real newlines.

### Other configuration

| Variable              | Default | Description                                                        |
|------------------------|---------|----------------------------------------------------------------------|
| `PORT`                 | 3000    | HTTP port the service listens on                                    |
| `GITHUB_ORG`           | —       | Default org used by the `/api/access-report` convenience endpoint    |
| `GITHUB_CONCURRENCY`   | 8       | Max concurrent requests to GitHub when fetching collaborators        |
| `CACHE_TTL_SECONDS`    | 300     | How long a generated report is cached before being recomputed        |

## Running the project

```bash
npm start
```

For auto-restart on file changes during development:

```bash
npm run dev
```

The service will log:

```
GitHub access report service listening on port 3000
```

## Calling the API

### Health check

```
GET /health
```

### Get the access report for a specific organization

```
GET /api/organizations/:org/access-report
```

Example:

```bash
curl http://localhost:3000/api/organizations/my-org/access-report
```

Add `?refresh=true` to bypass the cache and force a fresh fetch from
GitHub:

```bash
curl "http://localhost:3000/api/organizations/my-org/access-report?refresh=true"
```

### Get the access report for the default org (via `GITHUB_ORG`)

```bash
curl http://localhost:3000/api/access-report
```

### Invalidate the cached report for an org

```bash
curl -X DELETE http://localhost:3000/api/organizations/my-org/access-report/cache
```

### Example response

```json
{
  "organization": "my-org",
  "generatedAt": "2026-08-24T07:00:00.000Z",
  "cached": false,
  "summary": {
    "repositoryCount": 132,
    "userCount": 1042
  },
  "repositories": [
    {
      "name": "billing-service",
      "fullName": "my-org/billing-service",
      "private": true,
      "url": "https://github.com/my-org/billing-service",
      "collaboratorCount": 6
    }
  ],
  "users": [
    {
      "login": "alice",
      "id": 12345,
      "url": "https://github.com/alice",
      "siteAdmin": false,
      "repositories": [
        {
          "repository": "my-org/billing-service",
          "permission": "admin",
          "permissions": { "admin": true, "maintain": true, "push": true, "triage": true, "pull": true }
        }
      ]
    }
  ],
  "errors": []
}
```

- `users[].repositories[].permission` is the highest permission level
  derived from GitHub's permission map (`admin > maintain > push > triage
  > pull`).
- `errors` lists any repositories whose collaborators could not be fetched
  (e.g. due to insufficient token/App permissions on that specific repo) —
  the rest of the report is still returned rather than failing outright.

### Live verification performed during development

The endpoint was manually exercised end-to-end against the real GitHub API
(`GET /api/organizations/octokit/access-report`), confirming:
- Successful authentication with a PAT
- Pagination correctly listed all 71 repositories in the `octokit` org
- Bounded-concurrency collaborator fetching completed without errors
- The second identical request was served from cache (`"cached": true`)
  instead of re-hitting GitHub

## Running tests

```bash
npm test
```

Tests use Node's built-in test runner (`node --test`) and a mocked Octokit
client, so no real GitHub API calls or credentials are required to run
them.

## Assumptions & Design Decisions

- **"Access" = collaborator with a resolved permission level.** The report
  is built from the `GET /repos/{owner}/{repo}/collaborators` endpoint with
  `affiliation=all`, which includes direct collaborators, team-based
  access, and organization-level access — i.e. a user's *effective* access
  to the repo, not just direct grants. Team membership itself is not
  broken out separately in this version; only the resulting per-repo
  permission is reported per user.
- **In-memory caching** was chosen over a persistent store (e.g. Redis) to
  keep the deliverable self-contained and simple to run. In a real
  production deployment behind multiple instances, this cache should be
  swapped for a shared store (Redis) or the report should be generated by
  a background job and persisted, since GitHub API calls for 100+ repos /
  1000+ users can take a nontrivial amount of time and shouldn't be
  recomputed per-instance.
- **Bounded concurrency (`p-limit`, default 8)** is used rather than fully
  sequential fetching (too slow at scale) or fully parallel fetching (risk
  of hitting GitHub's secondary rate limits). This is configurable via
  `GITHUB_CONCURRENCY`.
- **Partial failures don't fail the whole report.** If collaborators for a
  specific repository can't be fetched (e.g. permission issues), that
  repository is included in the report with 0 collaborators and an entry
  in the top-level `errors` array, rather than failing the entire request.
  This was directly observed during live testing against a public org the
  token had only read access to.
- **Two auth strategies were both implemented** because a PAT is the
  simplest to set up for a quick evaluation, while a GitHub App is the
  more correct choice for a real production integration at this scale
  (dedicated rate limits, no dependency on an individual user's account,
  fine-grained repository permissions).
- Rate-limit backoff/retry logic is intentionally not custom-built —
  Octokit's request layer already surfaces standard GitHub rate limit
  errors, and the bounded concurrency plus caching layer are the primary
  mechanisms used here to stay within GitHub's limits at scale. Adding
  `@octokit/plugin-retry` / `@octokit/plugin-throttling` would be a natural
  next step for a production hardening pass.
