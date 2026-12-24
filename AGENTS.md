# api

Use Bun as the runtime, package manager, script runner and test runner (`bun`, `bun install`, `bun run`, `bunx`, `bun test`), not Node, npm, yarn, pnpm, Jest or Vitest. Bun loads `.env` itself, so don't add dotenv.

## Testing

- `bun run test:unit`: all offline tests (app, cinema, MCP, cache and parsing).
- `test/app.test.ts` also runs against a live server when `API_URL` is set. CI uses it to test the container.
- `bun run test:integration`: scrapes the live panierdeladour.com site, so a failure can come from the site rather than from your change.
- `bun run test:db`: needs `DATABASE_URL` and empties the `cache` table of that database. Plain `bun test` includes it when `DATABASE_URL` is set.

## Code Intelligence

The TypeScript LSP is enabled in `.claude/settings.json`; use it to find definitions and usages of a symbol, and text search for everything else.

After editing code, run `bun run lint`: it is type-aware and is the root project's type check.

## Public API

This is a public API consumed by external clients. When adding or modifying endpoints:

- Keep OpenAPI documentation accurate: update `summary`, `description`, `operationId`, and TypeBox schema descriptions/examples for every affected field and route.
- Keep the MCP server in sync: update tool names, descriptions, and parameters in the module's `mcp-tools.ts` (`src/modules/*/mcp-tools.ts`) to match any API changes.
- Keep the `@thanaen/api-client` client in sync (see _Client package_ section).

## Client package

`packages/api-client/` publishes `@thanaen/api-client` on npm. Mirror any change to the public API surface in the client in the same PR, so the published types keep matching the API:

- Add / remove / rename an endpoint → update `packages/api-client/src/client.ts`
- Change a request or response schema → update the corresponding interface in `packages/api-client/src/types.ts` (these are hand-written plain TS interfaces, kept in shape-parity with `src/modules/*/model.ts`)
- Change an error shape or status code → update `packages/api-client/src/errors.ts` and the error-handling branch in `client.ts`
- Add / update a test in `packages/api-client/test/` covering the change

Versioning rules for `packages/api-client/package.json`:

- patch: bug fix in client only
- minor: new endpoint or non-breaking additive field
- major: breaking change in a request or response shape

The client is versioned independently from the API, but it carries a `BUILT_FOR_API_VERSION` constant generated at build time from the root `package.json`. When you bump the root API version for a change that affects the client, bump the client version too so `BUILT_FOR_API_VERSION` reflects the API it was tested against.

### Release commands

After bumping `packages/api-client/package.json` and merging to `master`:

```sh
# from master, at the merge commit
VERSION=$(jq -r .version packages/api-client/package.json)
git tag "client-v$VERSION"
git push origin "client-v$VERSION"
```

The `publish-client` workflow picks up the tag, verifies it matches `package.json`, publishes to npm (Trusted Publishing / OIDC, with provenance), and creates a GitHub Release with auto-generated notes.

## Notes

- The skills in `.agents/skills` and `.claude/skills` are third-party copies that a bot updates from `skills-lock.json`. Don't edit them by hand: local changes get overwritten.
- This repo runs an Elysia 2 release candidate, pinned to an exact version. Check the installed types when the `elysiajs` skill disagrees. v2 docs: https://next.elysiajs.com/llms.txt.
- Production runs an executable compiled ahead of time (`build.ts`, `Dockerfile`). `src/index.ts` is loaded during the build, so keep `.listen()` in `src/server.ts` and register the same routes and hooks at build and at run time.
- To change the database schema, edit `src/db/schema.ts`, run `bun run db:generate`, and commit the resulting files in `drizzle/`. `db:migrate` applies pending migrations to whatever `DATABASE_URL` points to; the CI `migrate` job runs it for production on each push to `master`. Vercel doesn't pass environment variables to the Dockerfile, so deployments never migrate, and a preview needs a manual run against its own Neon branch.
- Don't bypass the type checker with `any`, `as`, `!` or `@ts-ignore`. Validate data that comes from outside (scraped pages, upstream JSON, database rows) before typing it.
