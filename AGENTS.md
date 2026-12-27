# api

The API is written in Blood (`src/**/*.blood`). Read the language guide with `blood guide` before you edit it: the language is new, changes often and is absent from training data. `blood guide std` lists the standard library, and `blood show NAME` prints any definition.

For the TypeScript that is left (end-to-end tests and `packages/api-client`), use Bun as the runtime, package manager, script runner and test runner (`bun`, `bun install`, `bun run`, `bunx`, `bun test`), not Node, npm, yarn, pnpm, Jest or Vitest. Bun loads `.env` itself, so don't add dotenv.

## Testing

- `bun run test:unit`: the Blood tests, beside the code in `*_tests.blood`. They are offline, except that with `DATABASE_URL` set, one of them empties the `cache` table of that database.
- `bun run test:server`: starts `dist/server`, so run `bun run build` first. With `API_URL`, `test/app.test.ts` and `test/mcp.test.ts` run against that server instead. CI uses it to test the container.
- `bun run test:integration`: scrapes the live sites, so a failure can come from a site rather than from your change.
- `bun run test:db`: runs that one test alone.

After editing Blood code, run `bun run check`. After editing TypeScript, run `bun run lint`: it is type-aware and is the root project's type check. The TypeScript LSP is enabled in `.claude/settings.json`; use it to find definitions and usages of a TypeScript symbol.

## Public API

This is a public API consumed by external clients. When adding or modifying endpoints:

- Keep OpenAPI documentation accurate: update `summary`, `description`, `operationId`, and schema descriptions/examples in `src/openapi.blood` for every affected field and route. The document is written by hand: only `bun run test:integration` compares it with real responses.
- Keep the MCP server in sync: update tool names, descriptions, and parameters in `src/mcp/tools.blood` to match any API changes.
- Keep the `@thanaen/api-client` client in sync (see _Client package_ section).

## Client package

`packages/api-client/` publishes `@thanaen/api-client` on npm. Mirror any change to the public API surface in the client in the same PR, so the published types keep matching the API:

- Add / remove / rename an endpoint → update `packages/api-client/src/client.ts`
- Change a request or response schema → update the corresponding interface in `packages/api-client/src/types.ts` (these are hand-written plain TS interfaces, kept in shape-parity with `src/*/model.blood`, and `Timestamped` in `src/json.blood`)
- Change an error shape or status code (`src/routes.blood`) → update `packages/api-client/src/errors.ts` and the error-handling branch in `client.ts`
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
- Open the signal watcher before anything that starts a thread (`src/main.blood`). A thread that starts earlier lets SIGTERM end the process before it delivers its telemetry.
- To change the database schema, add an SQL file to `migrations/`. `bun run db:migrate` applies pending migrations to whatever `DATABASE_URL` points to; the CI `migrate` job runs it for production on each push to `master`. Vercel doesn't pass environment variables to the Dockerfile, so deployments never migrate, and a preview needs a manual run against its own Neon branch.
- In TypeScript, don't bypass the type checker with `any`, `as`, `!` or `@ts-ignore`. Validate data that comes from outside (scraped pages, upstream JSON, database rows) before typing it.
