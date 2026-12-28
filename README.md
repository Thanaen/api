# Paniers de l'Adour API

An API that scrapes and serves structured data from [panierdeladour.com](https://www.panierdeladour.com) and [moncine-anglet.com](https://www.moncine-anglet.com), written in [Blood](https://blood-lang.org/) and deployed on Vercel.

> [!WARNING]
> Blood is an early pre-alpha. Its authors haven't had its TLS and cryptography audited, and advise against using them in production. This API uses them for every outgoing HTTPS request, including the ones that carry the database credentials.

## Development

You need [Blood](https://github.com/anomalyco/blood#install) and Clang 16 or newer. Bun runs the end-to-end tests, the linter for TypeScript and the scripts of `package.json`.

```bash
bun install
blood pkg fetch
bun run dev
```

Open http://localhost:3000/ to see the result. The server doesn't read `.env` files itself: use `bun --env-file=.env.local run dev` to pass it one.

## Build and deployment

`bun run build` compiles the server to a native executable, `dist/server`. It only runs on the platform that built it, and needs a CPU with AVX2 (Intel Haswell or AMD Zen, or newer).

Vercel builds the `Dockerfile` and runs the image as a [container Function](https://vercel.com/docs/functions/runtimes/container). To run the same image locally:

```bash
docker build --tag api .
docker run --rm --publish 8080:80 api
API_URL=http://localhost:8080 bun test test/app.test.ts test/mcp.test.ts
```

`package.blood` sets the Blood version. To change it:

1. Update `toolchain` in `package.blood`.
2. Run `blood pkg update` to update `package.lock`.
3. Update the two checksums in `scripts/install-blood.sh`, which installs Blood in CI and in the image.

## Database

### Architecture

The API uses a two-tier caching strategy to minimize upstream scraping:

1. **L1 — In-memory** (`src/cache.blood`): TTL-based map. Fastest, but lost on every Vercel cold start. A new server fills it in the background with the current entries of the database, without asking the sites.
2. **L2 — Neon PostgreSQL** (`src/store.blood`): Persistent cache, over the SQL-over-HTTP endpoint of Neon (`src/neon.blood`). Survives cold starts. Stores up to 4 historical entries per cache key. A read that takes more than 100 ms no longer holds up the upstream scrape: the first of the two to return data wins. Only a basket asked for while the list in memory has expired waits for the database first, for up to 1.5 s. Writes happen in the background.
3. **Upstream scrape**: Scrapes when both caches miss, or when the database is slow or down.

An entry that expired less than an hour ago is still answered at once, while the API fetches a new one in the background (`src/refresh.blood`). Data that was only kept for a few minutes, such as an incomplete programme, is answered for as many minutes more. While the site is down, the API fetches each expired entry again once a minute at most, and answers 502 when the hour is over. What it has no recent entry for, such as an id that the expired list lacks, still waits for the site.

The CDN of Vercel also keeps the home redirect and the documentation, which only change with a deployment, so most requests for them don't start a server.

### Environment Variables

| Variable                    | Required | Description                                                                                                                                  |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`              | No       | Neon PostgreSQL connection string for the persistent L2 cache. Without it, the API falls back to in-memory cache plus live upstream fetches. |
| `NEON_LOCAL_FETCH_ENDPOINT` | No       | Set to `http://localhost:5432/sql` when using neon-local for local dev.                                                                      |
| `POSTHOG_API_KEY`           | No       | PostHog project token ([safe to expose](https://posthog.com/docs/api/leaked-api-keys)). Enables server-side telemetry and error tracking.    |
| `POSTHOG_HOST`              | No       | Override the PostHog host when using a region-specific or self-hosted instance.                                                              |

On Vercel, the Neon integration sets `DATABASE_URL` and related variables for Production and Preview only. They are marked **Sensitive**, which Vercel doesn't allow on a connection that includes Development. Their values can't be read back from Vercel, not even with `vercel env pull`, so use neon-local for local work (see below).

To change the environments or the Sensitive option, open the database under _Storage_ in Vercel, then _Projects → Update Project Connection_.

### Local Database Setup

1. Add to `.env.local` (the Neon values come from the Neon console):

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

3. Create the tables:
   ```bash
   bun --env-file=.env.local run db:migrate
   ```

### Migrations

Migrations are the SQL files of `migrations/`. `bun run db:migrate` applies the missing ones in the order of their names, all in one transaction. It counts the files already applied, so never remove one, and never add one that sorts before another.

To change the schema, add a file with the next number, such as `0002_add_source.sql`. Put `--> statement-breakpoint` between two statements, because Neon runs one statement per query.

The records are in `drizzle.__drizzle_migrations`, the table of the tool that applied the first files.

### CI database testing

CI's `test-db` job starts an empty Postgres container for each run, applies the
migrations in `migrations/`, then runs the Blood tests against it. It needs no
secret and never connects to Neon. The API sends its queries over HTTP, so the job
puts Neon's proxy in front of Postgres, using the
[local-neon-http-proxy](https://github.com/TimoWilhelm/local-neon-http-proxy)
image.

GitHub Actions secrets used by the other jobs:

| Secret            | Purpose                                                                            |
| ----------------- | ---------------------------------------------------------------------------------- |
| `DATABASE_URL`    | Production connection string — used only by the `migrate` job on pushes to master. |
| `NEON_API_KEY`    | Neon API key — used by the cleanup workflow.                                       |
| `NEON_PROJECT_ID` | Neon project ID — used by the cleanup workflow.                                    |

### Neon branch hygiene

Two safety nets guard against branch-limit exhaustion:

1. **`.github/workflows/neon-cleanup.yml`** — after each push to master,
   deletes the Neon `preview/…` branches whose pull requests are all merged or
   closed. Can be run manually via `workflow_dispatch` with a `dry_run` option.
2. **Vercel Ignored Build Step** — `scripts/vercel-ignore-build.sh` skips
   builds (and therefore Neon branch creation for previews) for changes that
   touch nothing in the image: only `Dockerfile`, `.dockerignore`, `vercel.json`
   and the files that `.dockerignore` lets through (its `!` lines) trigger a build.
   Configure it in Vercel: _Settings → Git → Ignored Build Step → Run my own
   command_ → `bash scripts/vercel-ignore-build.sh`.

Also verify the Vercel ↔ Neon integration has **"Delete branch when the
deployment is removed"** enabled so preview branches are pruned when
Vercel prunes their deployment.

## Testing

| Command                    | What it covers                                                       | Requirements    |
| -------------------------- | -------------------------------------------------------------------- | --------------- |
| `bun run test:unit`        | Blood tests: parsing, cache, routes and MCP, with stubbed sites      | None            |
| `bun run test:server`      | The built server over HTTP: REST, the official MCP client, telemetry | `bun run build` |
| `bun run test:db`          | The database cache. Empties the `cache` table                        | `DATABASE_URL`  |
| `bun run test:integration` | Live scraping, and whether responses match the OpenAPI document      | Network access  |

`bun run check` type-checks and lints the Blood code. The database test does nothing without `DATABASE_URL`. With it, `test:unit` runs it too.
