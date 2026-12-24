# Paniers de l'Adour API

An ElysiaJS API that scrapes and serves structured data from [panierdeladour.com](https://www.panierdeladour.com), deployed on Vercel.

## Development

```bash
bun install
bun run dev
```

Open http://localhost:3000/ to see the result.

## Build and deployment

`bun run build` compiles the server to a native executable, `dist/server`, in two ahead-of-time steps (see `build.ts`):

1. Elysia's AOT plugin generates the route handlers and validators.
2. Bun's AOT compiler turns the app, its dependencies and the runtime into one executable without a JIT.

The executable only runs on the platform that built it.

Vercel builds the `Dockerfile` and runs the image as a [container Function](https://vercel.com/docs/functions/runtimes/container). To run the same image locally:

```bash
docker build --tag api .
docker run --rm --publish 8080:80 api
API_URL=http://localhost:8080 bun test test/app.test.ts
```

The Bun version is set in both `Dockerfile` and `packageManager` in `package.json`. Change them together: CI checks that they match.

## Database

### Architecture

The API uses a two-tier caching strategy to minimize upstream scraping:

1. **L1 — In-memory** (`src/modules/paniers/cache.ts`): TTL-based `Map` cache. Fastest, but lost on every Vercel cold start.
2. **L2 — Neon PostgreSQL** (`src/db/cache-repository.ts`): Persistent cache using Drizzle ORM over `@neondatabase/serverless`. Survives cold starts. Stores up to 4 historical entries per cache key.
3. **Upstream scrape**: Falls through to scraping when both caches miss.

### Environment Variables

| Variable                    | Required | Description                                                                                                                                  |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`              | No       | Neon PostgreSQL connection string for the persistent L2 cache. Without it, the API falls back to in-memory cache plus live upstream fetches. |
| `NEON_LOCAL_FETCH_ENDPOINT` | No       | Set to `http://localhost:5432/sql` when using neon-local for local dev.                                                                      |
| `POSTHOG_API_KEY`           | No       | Enables PostHog server-side telemetry and error tracking.                                                                                    |
| `POSTHOG_HOST`              | No       | Override the PostHog host when using a region-specific or self-hosted instance.                                                              |

On Vercel, the Neon integration sets `DATABASE_URL` and its variants (`PG*`, `POSTGRES_*`, `NEON_PROJECT_ID`) for
Production and Preview only. They are stored as secrets, so nobody can read them back from the dashboard or the CLI,
and `vercel env pull` doesn't return them. For local work, use neon-local as described below. To change these settings,
open _Storage → thanaen-api-db → Projects → ⋮ → Update Project Connection_: Vercel doesn't allow the **Sensitive**
option on a connection that includes Development.

`POSTHOG_API_KEY` is the PostHog project token, which is
[safe to expose](https://posthog.com/docs/api/leaked-api-keys).

### Local Database Setup

1. Add to `.env.local`:

   ```
   NEON_API_KEY=<your-neon-api-key>
   NEON_PROJECT_ID=<your-neon-project-id>
   BRANCH_ID=<your-neon-branch-id>
   DATABASE_URL=postgres://neon:npg@localhost:5432/neondb
   NEON_LOCAL_FETCH_ENDPOINT=http://localhost:5432/sql
   ```

2. Start neon-local:

   ```bash
   docker compose up -d
   ```

3. Push the schema:
   ```bash
   DATABASE_URL=postgres://neon:npg@localhost:5432/neondb bunx drizzle-kit push
   ```

> `bunx drizzle-kit` does **not** auto-load `.env.local` — pass `DATABASE_URL` explicitly or use `bun --env-file=.env.local x drizzle-kit push`.

### Migrations

Schema is defined in `src/db/schema.ts`. Migrations live in `drizzle/` and are committed to git.

| Command               | Description                                                        |
| --------------------- | ------------------------------------------------------------------ |
| `bun run db:generate` | Generate a migration from schema changes (commit the result)       |
| `bun run db:push`     | Push schema directly to the database (dev only, no migration file) |
| `bun run db:migrate`  | Apply pending migrations (production)                              |
| `bun run db:studio`   | Open Drizzle Studio for visual DB inspection                       |

After changing `src/db/schema.ts`, run `db:generate` and commit the resulting migration file.

### CI database testing

CI's `test-db` job connects **directly** to a single long-lived Neon branch
named `ci-tests` (reused across every run) via its pooled connection string.
The schema is dropped and re-migrated at the start of each run. This keeps
the project's Neon branch count constant regardless of PR volume and avoids
spawning a `neon_local` container.

Required GitHub Actions secrets:

| Secret              | Purpose                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `CI_DATABASE_URL`   | Pooled connection string for the `ci-tests` Neon branch (copy from Neon dashboard).      |
| `NEON_API_KEY`      | Neon API key — used by the cleanup workflow.                                             |
| `NEON_PROJECT_ID`   | Neon project ID — used by the cleanup workflow.                                          |
| `NEON_CI_BRANCH_ID` | ID of the `ci-tests` branch — used by the cleanup workflow to preserve it during purges. |
| `DATABASE_URL`      | Production connection string — used only by the `migrate` job on pushes to master.       |

The `test-db` job uses a `concurrency: neon-ci-tests-branch` group so only
one run mutates the shared branch at a time.

### Neon branch hygiene

Two safety nets guard against branch-limit exhaustion:

1. **`.github/workflows/neon-cleanup.yml`** — daily cron that deletes any
   non-primary, non-`ci-tests` Neon branch older than 24h. Covers orphaned
   Vercel preview branches and cancelled-CI edge cases. Can be run manually
   via `workflow_dispatch` with a `dry_run` option.
2. **Vercel Ignored Build Step** — `scripts/vercel-ignore-build.sh` skips
   preview builds (and therefore Neon branch creation) for changes that
   only touch docs, `packages/api-client/**`, `.github/**`, or `scripts/**`.
   Configure it in Vercel: _Settings → Git → Ignored Build Step → Run my own
   command_ → `bash scripts/vercel-ignore-build.sh`.

Also verify the Vercel ↔ Neon integration has **"Delete branch when the
deployment is removed"** enabled so preview branches are pruned when
Vercel prunes their deployment.

## Testing

| Command                    | What it covers                         | Requirements   |
| -------------------------- | -------------------------------------- | -------------- |
| `bun run test:unit`        | App, endpoints, MCP, cache and parsing | None           |
| `bun run test:db`          | Database integration (CacheRepository) | `DATABASE_URL` |
| `bun run test:integration` | Endpoint tests (live scraping)         | Network access |

When `DATABASE_URL` is unset, `test/cache-repository.test.ts` is skipped so a plain `bun test` can still run in environments without Neon configured.
