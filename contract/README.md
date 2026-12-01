# API contract

[`openapi.yaml`](openapi.yaml) is the agreement between the client and the backend: every
request the client makes, and every response the backend can give. Both sides build against
it at the same time. The client doesn't wait for backend endpoints, and the backend doesn't
guess what the client needs.

It documents the API as of the MVP merge ([Copetim1/DJLagway#7](https://github.com/Copetim1/DJLagway/pull/7)), plus
the planned 1.1 additions for mix recordings and library and journal management. It is version `1.1.0`. The
"Planned in 1.1" section at the top of `openapi.yaml` lists what the backend still has to build.

| File | What it is |
| --- | --- |
| `openapi.yaml` | The contract (OpenAPI 3.1). Edit this, nothing else, to change the API's shape |
| `mock-server.ts` | A mock API served straight from the contract, for UI work without a backend |
| `spec.ts` | Loads and validates against the contract. Used by the mock and the backend tests |
| `../client/src/contract.gen.ts` | TypeScript types generated from the contract. Never edit by hand |
| `../tests/contract.test.ts` | Calls the real backend and checks every response against the contract |

To browse it, open `openapi.yaml` in any OpenAPI viewer, such as the VS Code "OpenAPI" extension or
https://editor.swagger.io (paste the file in).

## How the pieces keep each other honest

- **Backend:** `npm test` runs `tests/contract.test.ts`. It calls every operation and fails
  on a status code the contract doesn't list or a body that doesn't match the schema. It
  also compares the Express route table with the contract, so a route missing from either
  side fails the build.
- **Client:** `client/src/api.ts` takes all its types from `contract.gen.ts`. If a contract
  change breaks the client, `npm run typecheck` in `client/` fails.
- **CI:** `npm run contract:check` fails if `openapi.yaml` changed but `contract.gen.ts`
  wasn't regenerated.
- **Examples:** the tests check every example in the contract against its schema, so the
  mock never serves data the real backend couldn't.

## Building a feature in parallel

1. **Agree on the contract first.** Open a PR that changes only `openapi.yaml` and
   `contract.gen.ts` (run `npm run contract:types`). Someone from each side reviews it. Mark
   operations the backend hasn't built yet with `x-status: planned`:

   ```yaml
   /mix-sessions/{id}:
     delete:
       x-status: planned
       operationId: deleteMixSession
       ...
   ```

   Give every response an `example`. The mock serves it and the tests check it.

2. **Build both sides at once.**
   - UI: `npm run dev:mock` runs the client against the mock, which already serves the
     planned operations. Add the calls to `client/src/api.ts` using the generated types.
   - Backend: implement until `npm test` passes. The contract tests fail if a planned route
     exists on the server, so remove `x-status: planned` once it's built, and add the new
     operation to `tests/contract.test.ts` so its responses are checked.

3. **Switch the UI to the real backend.** `npm run dev`. If something breaks here, the contract
   was wrong or one side doesn't follow it. Fix the contract first, then the code.

### Changing an existing operation

- **Additive** (a new optional request field, a new response field, a new operation): bump
  the minor version, e.g. `1.0.0` → `1.1.0`. Old clients keep working.
- **Breaking** (removing or renaming a field, making a field required, changing a type or
  status code): bump the major version, and land the client and backend changes in the same
  PR so `main` always matches the contract.

## The mock server

```bash
npm run dev:mock    # mock on :4010 plus the client on :5173, pointed at it
npm run mock:api    # just the mock
```

It restarts when `openapi.yaml` changes. Sign in with any email and password.

- **Stateless.** Every response is the contract's example. Uploads, deletes and settings
  changes return success but don't stick.
- **Checks requests.** Operations that need auth return 401 without a bearer token. JSON
  bodies that don't match the contract get a 400 that says what's wrong, which is the quickest
  way to find a client bug. It doesn't apply Beginner/Experienced rules or parse uploads.
- **Plays audio.** Starter tracks serve the real MP3s, and every `/uploads/*` file plays a
  starter track, so decks load and play.
- **Roles follow the token.** Sign-in returns a Beginner token. Switching role on the Profile
  page works. To start as Experienced, run `MOCK_ROLE=Experienced npm run dev:mock`.
- **Error states on demand.** Run with
  `MOCK_PREFER="POST /tracks=413; GET /mix-sessions=500"` to make those operations return
  the contract's response for that status. From code or curl, send
  `Prefer: code=403, example=starterTrack` instead.

The client's dev server only proxies the paths listed in `client/vite.config.ts`. A new
top-level path, such as `/playlists`, needs adding there too.

## Quirks the contract records

These are how the MVP backend behaves. The contract documents them so neither side is
surprised. Each would be a breaking change to fix.

- **An invalid or expired token is a 403, not a 401.** 401 means no token was sent. A 403
  can also mean a Beginner tried an Experienced-only action. The `error` message tells them
  apart.
- **`POST /auth/register` doesn't return a token.** The client calls `POST /auth/login`
  right after.
- **`PUT /settings` is a partial update.** Send only the fields to change.
- **`POST /mix-sessions` returns the session without `trackA`/`trackB` summaries.** Only
  `GET /mix-sessions` includes them.
- **Audio under `/uploads` needs no token.** File names are random UUIDs, but anyone with
  the URL can play the file.
- **`POST /tracks/upload`** is a deprecated alias of `POST /tracks`.
- **`gestureSensitivity` is stored but unused, and `artworkUrl` is always null.** Both are
  reserved for later.
