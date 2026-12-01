/**
 * A mock of the DJLagway API, generated from contract/openapi.yaml, for building UI without
 * the backend or a database. `npm run mock:api` starts it on port 4010;
 * `npm run dev:mock` starts it together with the client.
 *
 * Every operation in the contract is served, including ones marked `x-status: planned`
 * that the backend hasn't built yet. It is stateless: each response is the example from
 * the contract, so uploads, deletes and settings changes don't stick.
 *
 * What it does check, like the real server:
 *  - Operations that need auth get a 401 without an `Authorization: Bearer` header.
 *  - JSON request bodies are validated against the contract; a mismatch is a 400 whose
 *    message says what's wrong. This is the fastest way to find a client/contract mismatch.
 *
 * Choosing a response:
 *  - `Prefer: code=413` returns the contract's 413 for that operation.
 *  - `Prefer: example=beginner` picks a named example.
 *  - MOCK_PREFER="POST /tracks=413; GET /mix-sessions=500" does the same without touching
 *    client code, for seeing error states in the UI.
 *  - MOCK_ROLE=Experienced makes login hand out Experienced tokens. A role in the request
 *    body (register, PATCH /auth/role) or in the bearer token wins over it, so switching
 *    role on the Profile page works as it does for real.
 *
 * Audio: /starter-tracks/* serves the real starter MP3s, and every /uploads/* request plays
 * a starter track, so decks load and play.
 */
import fs from 'fs';
import path from 'path';
import express, { Request, Response } from 'express';
import { ajv, contract, deref, operations, Operation, validatorFor } from './spec';

const PORT = Number(process.env.MOCK_PORT || 4010);
const STARTER_DIR = path.join(__dirname, '..', 'starter-tracks');

type Json = any;

const app = express();
// No CORS: the browser reaches the mock through the Vite dev server's proxy, which is
// same-origin, so no cross-origin access is needed. And don't advertise Express.
app.disable('x-powered-by');
app.use(express.json());

app.use((req, res, next) => {
  res.on('finish', () => console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode}`));
  next();
});

// Audio, so the decks have something to play.
app.use('/starter-tracks', express.static(STARTER_DIR));
const standIn = fs.readdirSync(STARTER_DIR).find((f) => f.endsWith('.mp3'));
app.get('/uploads/:fileName', (_req, res) => {
  if (!standIn) return res.status(404).send('No starter MP3s to stand in for uploads');
  res.sendFile(path.join(STARTER_DIR, standIn));
});

const AUDIO_PATHS = ['/starter-tracks/{fileName}', '/uploads/{fileName}'];

/** "POST /tracks=413; GET /tracks=500" -> { "POST /tracks": "413", ... } */
const forced: Record<string, string> = Object.fromEntries(
  (process.env.MOCK_PREFER ?? '')
    .split(';')
    .map((rule) => rule.trim().split('='))
    .filter(([key, value]) => key && value)
    .map(([key, value]) => [key.trim().replace(/\s+/, ' '), value.trim()]),
);

function prefer(req: Request, op: Operation): { code?: string; example?: string } {
  const out: { code?: string; example?: string } = {};
  const forcedCode = forced[`${op.method} ${op.path}`];
  if (forcedCode) out.code = forcedCode;
  for (const part of (req.header('prefer') ?? '').split(/[,;]/)) {
    const [key, value] = part.trim().split('=');
    if (key === 'code' || key === 'example') out[key] = value;
  }
  return out;
}

/** The payload of a JWT, if it is readable. */
function claimsOf(token: string | undefined): Json | undefined {
  try {
    return JSON.parse(Buffer.from(token!.split('.')[1], 'base64url').toString());
  } catch {
    return undefined;
  }
}

/** An unsigned JWT the client can read `exp` and `role` from, like a real one. */
function mockToken(claims: Json): string {
  const part = (obj: Json) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}.mock-signature`;
}

const isRole = (value: unknown) => value === 'Beginner' || value === 'Experienced';

const TOKEN_LIFETIME_S = 7 * 24 * 60 * 60; // the backend's default JWT_EXPIRES_IN

/**
 * Make role and token in the example follow the request, so role switching works.
 * Tokens are minted fresh with a 7-day expiry, like the backend's: the client logs out
 * when `exp` passes, so a fixed example token would eventually stop working.
 */
function personalize(body: Json, req: Request): Json {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const claims = claimsOf(req.header('authorization')?.replace(/^Bearer /, ''));
  const role = [req.body?.role, claims?.role, process.env.MOCK_ROLE].find(isRole);

  const out = structuredClone(body);
  if (role && 'role' in out) out.role = role;
  if (role && out.user && 'role' in out.user) out.user.role = role;
  if (typeof out.token === 'string') {
    const example = claimsOf(out.token) ?? {};
    const now = Math.floor(Date.now() / 1000);
    out.token = mockToken({
      ...example,
      role: role ?? example.role ?? out.user?.role,
      iat: now,
      exp: now + TOKEN_LIFETIME_S,
    });
  }
  return out;
}

function pickExample(media: Json, name?: string): Json {
  const named = media.examples ?? {};
  if (name && named[name]) return deref(named[name]).value;
  if (media.example !== undefined) return media.example;
  const first = Object.values(named)[0];
  return first === undefined ? undefined : deref(first).value;
}

function respond(op: Operation, status: string, req: Request, res: Response, exampleName?: string) {
  const declared = op.spec.responses[status];
  if (!declared) {
    return res.status(500).json({
      error: `Mock: ${op.method} ${op.path} has no ${status} response in the contract ` +
        `(it has ${Object.keys(op.spec.responses).join(', ')})`,
    });
  }
  const content = deref(declared).content;
  if (!content) return res.status(Number(status)).end();

  const [mediaType, media] = Object.entries<Json>(content)[0];
  const body = pickExample(media, exampleName);
  if (body === undefined) {
    return res.status(Number(status)).json({ error: `Mock: no example for ${op.method} ${op.path} ${status}` });
  }
  res.status(Number(status)).type(mediaType);
  return mediaType.endsWith('json') ? res.json(personalize(body, req)) : res.send(body);
}

function handler(op: Operation) {
  const successStatus = Object.keys(op.spec.responses).find((s) => s.startsWith('2')) ?? '200';

  return (req: Request, res: Response) => {
    const { code, example } = prefer(req, op);
    if (code) return respond(op, code, req, res, example);

    if (op.requiresAuth && !req.header('authorization')?.startsWith('Bearer ')) {
      return respond(op, '401', req, res);
    }

    const jsonBody = op.spec.requestBody && deref(op.spec.requestBody).content?.['application/json'];
    if (jsonBody?.schema) {
      const validate = validatorFor(jsonBody.schema);
      if (!validate(req.body)) {
        return res.status(400).json({
          error: `Mock: request body does not match the contract: ${ajv.errorsText(validate.errors)}`,
        });
      }
    }

    return respond(op, successStatus, req, res, example);
  };
}

for (const op of operations) {
  if (AUDIO_PATHS.includes(op.path)) continue;
  const expressPath = op.path.replace(/{(\w+)}/g, ':$1');
  (app as Json)[op.method.toLowerCase()](expressPath, handler(op));
}

app.use((req, res) => {
  res.status(404).json({ error: `Mock: ${req.method} ${req.path} is not in the API contract` });
});

app.listen(PORT, () => {
  const planned = operations.filter((op) => op.planned).length;
  console.log(
    `Mock DJLagway API (contract v${contract.info.version}) on http://localhost:${PORT}: ` +
      `${operations.length} operations` +
      (planned ? `, ${planned} planned and not yet in the backend` : ''),
  );
});
