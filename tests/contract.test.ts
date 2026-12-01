/**
 * The backend against contract/openapi.yaml.
 *
 * Every response below goes through expectContract, which fails on a status the contract
 * doesn't declare or a body that doesn't match its schema. The last block checks that the
 * suite reached every operation, and that the server has no routes the contract leaves out.
 * Behaviour in depth lives in api.test.ts and tracks.test.ts; this file is about shape.
 */
import fs from 'fs';
import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../src/app';
import prisma from '../src/lib/prisma';
import { JWT_SECRET } from '../src/lib/config';
import { seedStarterTracks } from '../src/lib/starterTracks';
import { MAX_UPLOAD_BYTES, uploadedFilePath } from '../src/lib/uploads';
import { silentWav } from './audioFixtures';
import {
  contract,
  deref,
  expectContract,
  HTTP_METHODS,
  operations,
  seen,
  validatorFor,
} from './contract';

jest.mock('../src/lib/audioMeta', () => require('./audioFixtures').fakeAudioMeta);

const stamp = Date.now();
const beginner = { email: `c_beg_${stamp}@djlagway.dev`, username: `c_beg_${stamp}`, password: 'Password123!' };
const experienced = {
  email: `c_exp_${stamp}@djlagway.dev`,
  username: `c_exp_${stamp}`,
  password: 'Password123!',
  role: 'Experienced',
};

let beginnerToken: string;
let experiencedToken: string;
let starterTrack: { id: string; fileUrl: string };
let uploaded: { id: string; fileUrl: string };

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Send, check against the contract, and check the status the test expects. */
async function call(req: request.Test, status: number) {
  const res = await req;
  expectContract(res);
  expect(res.status).toBe(status);
  return res;
}

beforeAll(async () => {
  await seedStarterTracks();
  const starter = await prisma.track.findFirstOrThrow({ where: { ownerId: null, id: { startsWith: 'starter-' } } });
  starterTrack = starter;
});

afterAll(async () => {
  const leftovers = await prisma.track.findMany({
    where: { owner: { email: { in: [beginner.email, experienced.email] } } },
  });
  for (const track of leftovers) fs.rmSync(uploadedFilePath(track.fileUrl), { force: true });
  await prisma.user.deleteMany({ where: { email: { in: [beginner.email, experienced.email] } } });
  await prisma.$disconnect();
});

describe('Health', () => {
  it('GET /', async () => {
    await call(request(app).get('/'), 200);
  });
});

describe('Auth', () => {
  it('POST /auth/register', async () => {
    await call(request(app).post('/auth/register').send(beginner), 201);
    const res = await call(request(app).post('/auth/register').send(experienced), 201);
    expect(res.body.role).toBe('Experienced');

    await call(request(app).post('/auth/register').send(beginner), 409);
    await call(request(app).post('/auth/register').send({ email: 'x@y.z' }), 400);
    await call(request(app).post('/auth/register').send({ email: ['a'], username: 'u', password: 'p' }), 400);
  });

  it('POST /auth/login', async () => {
    let res = await call(request(app).post('/auth/login').send(beginner), 200);
    beginnerToken = res.body.token;
    res = await call(request(app).post('/auth/login').send(experienced), 200);
    experiencedToken = res.body.token;

    // The client reads these claims, so they are part of the contract.
    const claims = jwt.decode(beginnerToken) as Record<string, unknown>;
    expect(claims).toEqual(
      expect.objectContaining({ userId: expect.any(String), role: 'Beginner', exp: expect.any(Number) }),
    );

    await call(request(app).post('/auth/login').send({ ...beginner, password: 'wrong' }), 401);
    await call(request(app).post('/auth/login').send({ email: beginner.email }), 400);
    await call(request(app).post('/auth/login').send({ email: { not: 'a string' }, password: 'p' }), 400);
  });

  it('returns JSON errors for malformed JSON bodies', async () => {
    await call(
      request(app).post('/auth/login').set('Content-Type', 'application/json').send('{"email": '),
      400,
    );
  });

  it('GET /auth/me', async () => {
    await call(request(app).get('/auth/me').set(auth(beginnerToken)), 200);
    await call(request(app).get('/auth/me'), 401);
    await call(request(app).get('/auth/me').set(auth('not-a-jwt')), 403);

    const orphan = jwt.sign({ userId: randomUUID(), role: 'Beginner' }, JWT_SECRET);
    await call(request(app).get('/auth/me').set(auth(orphan)), 404);
  });

  it('PATCH /auth/role', async () => {
    const res = await call(
      request(app).patch('/auth/role').set(auth(beginnerToken)).send({ role: 'Beginner' }),
      200,
    );
    beginnerToken = res.body.token;
    await call(request(app).patch('/auth/role').set(auth(beginnerToken)).send({ role: 'Admin' }), 400);

    const orphan = jwt.sign({ userId: randomUUID(), role: 'Beginner' }, JWT_SECRET);
    await call(request(app).patch('/auth/role').set(auth(orphan)).send({ role: 'Experienced' }), 404);
  });
});

describe('Tracks', () => {
  const upload = (url: string, token: string) => request(app).post(url).set(auth(token));

  it('GET /tracks/starter', async () => {
    const res = await call(request(app).get('/tracks/starter'), 200);
    expect(res.body.every((t: { ownerId: unknown }) => t.ownerId === null)).toBe(true);
  });

  it('POST /tracks and its /tracks/upload alias', async () => {
    let res = await call(
      upload('/tracks', experiencedToken)
        .field('title', 'Contract Test Upload')
        .attach('file', silentWav(1), { filename: 'tone.wav', contentType: 'audio/wav' }),
      201,
    );
    uploaded = res.body;

    res = await call(
      upload('/tracks/upload', experiencedToken).attach('file', silentWav(1), {
        filename: 'alias.wav',
        contentType: 'audio/wav',
      }),
      201,
    );
    await call(request(app).delete(`/tracks/${res.body.id}`).set(auth(experiencedToken)), 204);

    await call(upload('/tracks', experiencedToken).field('title', 'No file'), 400);
    await call(
      upload('/tracks', experiencedToken).attach('file', silentWav(1), { filename: 'x.wav', contentType: 'audio/wav' }).field('title', 'x').attach('other', Buffer.from('x'), 'x.wav'),
      400,
    );
    await call(
      upload('/tracks', experiencedToken).attach('file', Buffer.alloc(MAX_UPLOAD_BYTES + 1), {
        filename: 'big.wav',
        contentType: 'audio/wav',
      }),
      413,
    );
    await call(request(app).post('/tracks'), 401);
  });

  it('GET /tracks', async () => {
    const res = await call(request(app).get('/tracks').set(auth(experiencedToken)), 200);
    expect(res.body.map((t: { id: string }) => t.id)).toEqual(
      expect.arrayContaining([uploaded.id, starterTrack.id]),
    );
    await call(request(app).get('/tracks'), 401);
    await call(request(app).get('/tracks').set(auth('expired')), 403);
  });

  it('GET /tracks/{id}', async () => {
    await call(request(app).get(`/tracks/${uploaded.id}`).set(auth(experiencedToken)), 200);
    await call(request(app).get(`/tracks/${starterTrack.id}`).set(auth(beginnerToken)), 200);
    // Another user's upload is a 404, not a 403.
    await call(request(app).get(`/tracks/${uploaded.id}`).set(auth(beginnerToken)), 404);
  });

  it('serves audio at fileUrl', async () => {
    await call(request(app).get(starterTrack.fileUrl), 200);
    await call(request(app).get(uploaded.fileUrl), 200);
    await call(request(app).get('/uploads/missing.mp3'), 404);
  });
});

describe('Mix sessions', () => {
  const session = () => ({
    trackAId: starterTrack.id,
    trackBId: uploaded.id,
    effectUsed: 'echo',
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    endedAt: new Date().toISOString(),
  });

  it('POST /mix-sessions', async () => {
    await call(request(app).post('/mix-sessions').set(auth(experiencedToken)).send(session()), 201);
    // Only trackAId and trackBId are required.
    const res = await call(
      request(app)
        .post('/mix-sessions')
        .set(auth(beginnerToken))
        .send({ trackAId: starterTrack.id, trackBId: starterTrack.id }),
      201,
    );
    expect(res.body.effectUsed).toBeNull();

    // Someone else's upload.
    await call(
      request(app).post('/mix-sessions').set(auth(beginnerToken)).send({ ...session(), effectUsed: 'lowpass' }),
      400,
    );
    await call(
      request(app)
        .post('/mix-sessions')
        .set(auth(beginnerToken))
        .send({ trackAId: starterTrack.id, trackBId: starterTrack.id, effectUsed: 'echo' }),
      403,
    );
    await call(
      request(app).post('/mix-sessions').set(auth(experiencedToken)).send({ ...session(), startedAt: 'yesterday' }),
      400,
    );
  });

  it('GET /mix-sessions', async () => {
    const res = await call(request(app).get('/mix-sessions').set(auth(experiencedToken)), 200);
    expect(res.body).toHaveLength(1);
  });

  let recording: { id: string; fileUrl: string };

  it('POST /tracks/recording', async () => {
    const [mine] = (await request(app).get('/mix-sessions').set(auth(experiencedToken))).body;
    const send = (token: string, fields: Record<string, string>, name = 'mix.webm', type = 'audio/webm;codecs=opus') => {
      const req = request(app).post('/tracks/recording').set(auth(token));
      for (const [k, v] of Object.entries(fields)) req.field(k, v);
      return req.attach('file', Buffer.from('fake opus'), { filename: name, contentType: type });
    };

    const res = await call(send(experiencedToken, { mixSessionId: mine.id, duration: '42' }), 201);
    recording = res.body;
    expect(res.body).toMatchObject({ source: 'mix', inLibrary: false, mixSessionId: mine.id, duration: 42 });
    expect(res.body.title).toBe(`${mine.trackA.title} × ${mine.trackB.title}`);
    expect(fs.existsSync(uploadedFilePath(recording.fileUrl))).toBe(true);

    await call(send(experiencedToken, { mixSessionId: mine.id, duration: '42' }), 409);
    await call(send(beginnerToken, { mixSessionId: mine.id, duration: '42' }), 404);
    await call(send(experiencedToken, { mixSessionId: mine.id }), 400);
    await call(send(experiencedToken, { mixSessionId: mine.id, duration: '42' }, 'notes.txt', 'text/plain'), 400);

    const journal = await call(request(app).get('/mix-sessions').set(auth(experiencedToken)), 200);
    expect(journal.body[0].recording).toMatchObject({ id: recording.id });
  });

  it('PATCH /tracks/{id}', async () => {
    const libraryIds = async () =>
      (await request(app).get('/tracks').set(auth(experiencedToken))).body.map((t: { id: string }) => t.id);
    expect(await libraryIds()).not.toContain(recording.id);

    const added = await call(
      request(app).patch(`/tracks/${recording.id}`).set(auth(experiencedToken)).send({ inLibrary: true }),
      200,
    );
    expect(added.body.inLibrary).toBe(true);
    expect(await libraryIds()).toContain(recording.id);

    const renamed = await call(
      request(app).patch(`/tracks/${recording.id}`).set(auth(experiencedToken)).send({ title: '  Friday warm-up ' }),
      200,
    );
    expect(renamed.body.title).toBe('Friday warm-up');

    await call(request(app).patch(`/tracks/${uploaded.id}`).set(auth(experiencedToken)).send({ inLibrary: false }), 400);
    await call(request(app).patch(`/tracks/${recording.id}`).set(auth(experiencedToken)).send({ title: ' ' }), 400);
    await call(request(app).patch(`/tracks/${starterTrack.id}`).set(auth(experiencedToken)).send({ title: 'x' }), 403);
    await call(request(app).patch(`/tracks/${recording.id}`).set(auth(beginnerToken)).send({ title: 'x' }), 404);
  });

  it('DELETE /mix-sessions/{id}', async () => {
    const [mine] = (await request(app).get('/mix-sessions').set(auth(experiencedToken))).body;
    // Another user's entry, and one that doesn't exist.
    await call(request(app).delete(`/mix-sessions/${mine.id}`).set(auth(beginnerToken)), 404);
    await call(request(app).delete(`/mix-sessions/${randomUUID()}`).set(auth(experiencedToken)), 404);
    await call(request(app).delete(`/mix-sessions/${mine.id}`).set(auth(experiencedToken)), 204);
    const after = await request(app).get('/mix-sessions').set(auth(experiencedToken));
    expect(after.body).toHaveLength(0);
    // Its recording went with it, from the library and from disk.
    await call(request(app).get(`/tracks/${recording.id}`).set(auth(experiencedToken)), 404);
    expect(fs.existsSync(uploadedFilePath(recording.fileUrl))).toBe(false);
  });
});

describe('Settings', () => {
  it('GET /settings', async () => {
    await call(request(app).get('/settings').set(auth(beginnerToken)), 200);
  });

  it('PUT /settings', async () => {
    const res = await call(
      request(app).put('/settings').set(auth(experiencedToken)).send({ preferredEffect: 'echo', smoothing: 0.7 }),
      200,
    );
    expect(res.body).toMatchObject({ preferredEffect: 'echo', smoothing: 0.7 });
    await call(request(app).put('/settings').set(auth(beginnerToken)).send({ preferredEffect: 'lowpass' }), 200);

    // Recording is for every role.
    const rec = await call(request(app).put('/settings').set(auth(beginnerToken)).send({ recordSessions: false }), 200);
    expect(rec.body.recordSessions).toBe(false);
    await call(request(app).put('/settings').set(auth(beginnerToken)).send({ recordSessions: 'no' }), 400);

    await call(request(app).put('/settings').set(auth(beginnerToken)).send({ smoothing: 0.2 }), 403);
    await call(request(app).put('/settings').set(auth(experiencedToken)).send({ smoothing: 2 }), 400);
  });
});

describe('Deleting tracks', () => {
  it('DELETE /tracks/{id}', async () => {
    await call(request(app).delete(`/tracks/${starterTrack.id}`).set(auth(experiencedToken)), 403);
    await call(request(app).delete(`/tracks/${uploaded.id}`).set(auth(beginnerToken)), 404);
    await call(request(app).delete(`/tracks/${uploaded.id}`).set(auth(experiencedToken)), 204);
  });
});

describe('The contract itself', () => {
  it('was exercised: every implemented operation returned a success response above', () => {
    const missing = operations
      .filter((op) => !op.planned)
      .filter((op) => ![...seen].some((s) => s.startsWith(`${op.method} ${op.path} 2`)))
      .map((op) => `${op.method} ${op.path}`);
    expect(missing).toEqual([]);
  });

  it('matches the routes the server actually has', () => {
    const served = expressRoutes().sort();
    const implemented = operations
      .filter((op) => !op.planned)
      .map((op) => `${op.method} ${op.path}`)
      .sort();
    const planned = operations.filter((op) => op.planned).map((op) => `${op.method} ${op.path}`);

    // Served but not in the contract: invisible to the client team. Add it to the contract.
    expect(served.filter((r) => !implemented.includes(r) && !planned.includes(r))).toEqual([]);
    // In the contract but not served: implement it, or mark it x-status: planned.
    expect(implemented.filter((r) => !served.includes(r))).toEqual([]);
    // Served but still marked planned: remove x-status from the contract.
    expect(planned.filter((r) => served.includes(r))).toEqual([]);
  });

  it('has examples that match their own schemas (the mock server serves them)', () => {
    const problems: string[] = [];
    for (const [where, media] of mediaTypeObjects()) {
      if (!media.schema) continue;
      const validate = validatorFor(media.schema);
      const examples: [string, unknown][] = [];
      if (media.example !== undefined) examples.push(['example', media.example]);
      for (const [name, ex] of Object.entries(media.examples ?? {})) examples.push([name, deref(ex).value]);
      for (const [name, value] of examples) {
        if (!validate(value)) problems.push(`${where} ${name}: ${JSON.stringify(validate.errors)}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

/** Every route Express serves, as "METHOD /contract/{style}" strings. */
function expressRoutes(): string[] {
  const routes: string[] = [];
  const add = (method: string, routePath: string) =>
    routes.push(`${method.toUpperCase()} ${routePath.replace(/:(\w+)/g, '{$1}')}`);

  for (const layer of (app as any)._router.stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) add(method, layer.route.path);
      continue;
    }
    // app.use('/auth', router) compiles to /^\/auth\/?(?=\/|$)/i
    const mount = String(layer.regexp.source)
      .replace(/^\^/, '')
      .replace('\\/?(?=\\/|$)', '')
      .replace(/\\\//g, '/');
    if (layer.name === 'router') {
      for (const inner of layer.handle.stack) {
        if (!inner.route) continue;
        const paths: string[] = Array.isArray(inner.route.path) ? inner.route.path : [inner.route.path];
        for (const p of paths) {
          for (const method of Object.keys(inner.route.methods)) add(method, mount + (p === '/' ? '' : p));
        }
      }
    } else if (layer.name === 'serveStatic') {
      add('get', `${mount}/{fileName}`);
    }
  }
  return [...new Set(routes)];
}

/** Every request and response media type object in the contract, with where it lives. */
function mediaTypeObjects(): [string, any][] {
  const found: [string, any][] = [];
  const collect = (where: string, holder: any) => {
    for (const [type, media] of Object.entries(deref(holder)?.content ?? {})) found.push([`${where} ${type}`, media]);
  };
  for (const [p, item] of Object.entries<any>(contract.paths)) {
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!op) continue;
      if (op.requestBody) collect(`${m.toUpperCase()} ${p} request`, op.requestBody);
      for (const [status, r] of Object.entries(op.responses ?? {})) collect(`${m.toUpperCase()} ${p} ${status}`, r);
    }
  }
  return found;
}
