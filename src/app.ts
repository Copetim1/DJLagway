import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import './lib/config';
import authRouter from './routes/auth';
import tracksRouter from './routes/tracks';
import mixSessionsRouter from './routes/mixSessions';
import settingsRouter from './routes/settings';
import { STARTER_TRACKS_URL_PATH } from './lib/starterTracks';
import { UPLOADS_DIR, UPLOADS_URL_PATH } from './lib/uploads';

const app = express();

app.use(cors());
app.use(express.json());
app.use(STARTER_TRACKS_URL_PATH, express.static(path.join(__dirname, '..', 'starter-tracks')));
app.use(UPLOADS_URL_PATH, express.static(UPLOADS_DIR));

app.use('/auth', authRouter);
app.use('/tracks', tracksRouter);
app.use('/mix-sessions', mixSessionsRouter);
app.use('/settings', settingsRouter);

app.get('/', (_req, res) => {
  res.send('DJLagway Backend API is running.');
});

// The API contract (contract/openapi.yaml) promises every error is { error: string } JSON.
// Without this, a malformed JSON body or an unexpected throw gets Express's HTML error page.
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
});

export default app;