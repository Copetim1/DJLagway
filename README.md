# DJLagway

DJLagway is a browser-based DJ instrument: a webcam tracks your hands, and hand position and
gestures control crossfade, volume and an audio effect across two decks.

This repo's root is the backend API: Express, TypeScript, Prisma and Postgres. It handles user
accounts, a starter library of songs every user can mix, the tracks each user uploads, and a
log of their mix sessions. The browser client
lives in [client/](client/).

## Prerequisites

- Node.js 20+
- PostgreSQL. The included `docker-compose.yml` runs one locally (needs Docker).

## Setup

```bash
npm install
cp .env.example .env        # then set JWT_SECRET to a long random string
docker compose up -d        # optional: start the local Postgres from docker-compose.yml
npx prisma db push          # create the tables from prisma/schema.prisma
npm install --prefix client
cp client/.env.example client/.env.local   # set VITE_API_URL to the backend's address
npm run dev                 # starts the backend and the client together
```

`npm run dev` runs both halves in one terminal, with output labelled `[api]` and `[client]`.
Open http://localhost:5173. Ctrl+C stops both. To run just one, use `npm run dev:server` or
`npm run dev:client`.

On macOS, port 5000 is often taken by AirPlay Receiver. If it is, set `PORT=3000` in `.env`
and `VITE_API_URL=http://localhost:3000` in `client/.env.local`.

## Starter library

Every user sees these songs alongside their own uploads. The MP3s live in
[starter-tracks/](starter-tracks/) and are committed to git. Their details are listed in
[src/lib/starterTracks.ts](src/lib/starterTracks.ts).

To add a song: put the MP3 in `starter-tracks/`, add an entry to the list with a new id, then
restart the server. Never change an existing id, because mix sessions refer to tracks by id.

## Mix recordings

The mix screen records what you hear (after crossfade, volume and effect) while a mix
session runs, and saves it to that session's journal entry when the session ends. A session
ends when both decks stop playing (paused, or both songs finished), when a deck gets a
different song, or when you leave the mix screen. Pressing play again starts a new one. A
**Recording** badge shows while it is on. Turn it off with **Record mixes**; the choice is
saved to your settings (`recordSessions`), and turning it off mid-mix discards that
recording. Recordings under 5 seconds are dropped, and a recording is lost if you close the
tab mid-mix (the session itself is still logged).

Journal entries with a recording have a player and an **Add to library** button. Added
mixes appear in the Library and the deck lists, tagged Mix.

## Uploaded tracks

Logged-in users can add their own MP3 or WAV files (20MB max). Files are saved under
`uploads/` (git-ignored; set `UPLOADS_DIR` in `.env` to store them elsewhere) and served at
`/uploads/<id>.<ext>`. The duration, and the title and artist when not given, are read from
the file with `music-metadata`.

| Request | What it does |
| --- | --- |
| `POST /tracks` (or `/tracks/upload`) | Multipart form: `file`, plus optional `title` and `artist`. Returns the new track (201). 400 for a wrong or unreadable file, 413 over 20MB |
| `GET /tracks/:id` | One of your tracks or a starter track. 404 for anyone else's |
| `DELETE /tracks/:id` | Deletes your track and its file (204). Starter tracks are 403. Mix sessions that used the track are deleted with it |

All three need an `Authorization: Bearer <token>` header.

`.env.example`'s `DATABASE_URL` matches the credentials in `docker-compose.yml`. Change it if
you use a different Postgres.

## Pages

| Page | What it's for |
| --- | --- |
| `/login`, `/register` | Sign in or create an account. New accounts are Beginners unless registered as Experienced |
| `/mix` | The DJ screen: two decks, the camera, gesture control and manual sliders |
| `/library` | Upload MP3/WAV tracks. Each track is tagged Uploaded, Mix or Starter. Rename your uploads and mixes inline. Delete an upload permanently (with an inline confirmation), or remove a mix from the library (it stays in the journal). Starter tracks are read-only. The deck dropdowns list tracks in the same order |
| `/journal` | Your past mix sessions: both tracks, the effect and when it ran. Play a session's recording, add it to the library, or delete the entry (which deletes its recording too). Deleted tracks show their saved title with "(deleted)" |
| `/profile` | Your account details, and switching between Beginner and Experienced |

`/` goes to `/mix`. Every page except login and register needs you to be signed in. You are
signed out after 15 minutes with no activity. Visible hands and playing music count as activity
on the mix screen.

## API routes

The API is defined in [contract/openapi.yaml](contract/openapi.yaml), the contract both the
client and the backend are built and tested against. Read
[contract/README.md](contract/README.md) before changing an endpoint. It also covers
running the client against a mock API with no backend or database (`npm run dev:mock`).

All of these except `/auth/register`, `/auth/login` and `/tracks/starter` need an
`Authorization: Bearer <token>` header.

| Request | What it does |
| --- | --- |
| `POST /auth/register`, `POST /auth/login` | Create an account / sign in. Login returns a JWT |
| `GET /auth/me` | The signed-in user, including `id` and `role` |
| `PATCH /auth/role` | Switch role. Returns the updated user and a new token carrying the new role |
| `GET /tracks/starter` | The starter library |
| `GET /tracks` | Starter tracks plus your uploads |
| `POST /tracks`, `GET /tracks/:id`, `DELETE /tracks/:id` | See [Uploaded tracks](#uploaded-tracks) |
| `GET /mix-sessions` | Your mix sessions, newest first |
| `POST /mix-sessions` | Log a session: `trackAId`, `trackBId`, `effectUsed`, `startedAt`, `endedAt` |
| `DELETE /mix-sessions/:id` | Delete one of your journal entries (204), and its recording once recordings exist. 404 for anyone else's |
| `POST /tracks/recording` | Upload a mix session's recording: `file` (WebM/Ogg/MP4, 100MB max), `mixSessionId`, `duration` |
| `PATCH /tracks/:id` | Rename your upload or mix (`title`), or add a mix to / remove it from the library (`inLibrary`) |
| `GET /settings`, `PUT /settings` | Your saved effect, hand-tracking and recording settings |

## Beginner vs Experienced

The server enforces the role rules (`src/routes/settings.ts`, `src/routes/mixSessions.ts`). The
client follows the same rules so Beginners never hit a 403.

| | Beginner | Experienced |
| --- | --- | --- |
| Effect | Lowpass only. Any saved effect is ignored | Lowpass, highpass or echo, chosen on the mix screen and saved to settings |
| Safety limits | Volume held between 20% and 90%. The lowpass never closes below 0.2 (about 460 Hz). Applies to gestures and sliders | None |
| Smoothing | Fixed, heavier than the default (steadier hands, a little more lag) | Adjustable 0 to 1 in Hand tracking settings |
| Hand tracking settings (mirror, swap hands, smoothing) | Hidden. Defaults are used | Shown. Loaded from and saved to `/settings` |
| First-visit controls overlay | Shown once per account. Reopen it with **Show controls** | Available from **Show controls** |

## Gestures

| Hand | Movement | Controls |
| --- | --- | --- |
| Right | Left / right | Crossfade between deck A and deck B. The full sweep happens across the middle half of the frame |
| Left | Up / down | Master volume (raise for louder) |
| Left | Thumb-to-index pinch | The active effect. An open hand means no effect, a closed pinch means the strongest effect |
| Left | Fist / open palm | Pause / play deck A. Volume and effect hold while the fist is closed |
| Right | Fist / open palm | Pause / play deck B |

Play and pause fire only when a hand switches between a fist and an open palm, and the new
shape has to hold for about 200 ms. Keeping a hand open does nothing, so crossfading never
restarts a deck. The first shape seen after calibration is only remembered: to start a paused
deck, close that hand into a fist, then open it. Pausing keeps the track's position.

What the pinch does for each effect:

- **Lowpass:** closing the pinch muffles the mix, down to 200 Hz.
- **Highpass:** closing the pinch thins the mix, removing everything below about 4 kHz.
- **Echo:** closing the pinch brings in repeats every 375 ms, with more feedback. Feedback is
  capped at 0.6, so the echo always dies away.

When you start the camera, a calibration checklist appears. It asks for your right hand, your
left hand and a left-hand pinch. Your hands take over the audio only after all three have been
seen. Until then, and if you choose **Skip, use sliders**, the manual sliders control the mix.
Once gestures are in control, a warning appears over the camera if a hand has been out of view
for more than half a second.

If the crossfade moves the wrong way, use **Swap hands** in Hand tracking settings. This needs an
Experienced account.

## Running on two machines

You can run the backend on one machine and use the app from another on the same network,
for example a desktop running the server and a laptop with the webcam.

**Server machine**

1. Follow [Setup](#setup), then run only the backend: `npm run dev:server`.
2. Find its LAN IP. On macOS run `ipconfig getifaddr en0`, on Windows run `ipconfig`, on Linux
   run `hostname -I`. This example uses `192.168.1.20`.
3. Allow incoming connections on the backend port (5000, or your `PORT`) if the firewall asks.

**Client machine** (the one with the webcam)

1. Clone the repo and run `npm install --prefix client`. This machine doesn't need Postgres or
   the root `.env`.
2. Create `client/.env.local` that points at the server machine:

   ```bash
   VITE_API_URL=http://192.168.1.20:5000
   ```

3. Start the client with `npm run dev:client` (or `npm --prefix client run dev`) and open
   http://localhost:5173 **on this machine**.

The Vite dev server proxies API requests and audio files to `VITE_API_URL`, so the browser only
ever talks to `localhost`. That matters because browsers allow camera access only on
`localhost` or HTTPS. Opening the client from a third machine by IP address won't work for the
same reason: the camera won't start.

To check the connection, open `http://192.168.1.20:5000/` from the client machine. You should
see "DJLagway Backend API is running."

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the backend and client together, with auto-reload |
| `npm run dev:server` | Run only the backend |
| `npm run dev:client` | Run only the client |
| `npm run dev:mock` | Run the client against a mock API generated from the contract. No backend or database needed |
| `npm run mock:api` | Run only the mock API, on port 4010 |
| `npm run contract:types` | Regenerate `client/src/contract.gen.ts` after changing `contract/openapi.yaml` |
| `npm run contract:check` | Fail if `client/src/contract.gen.ts` is out of date (run in CI) |
| `npm test` | Backend tests, including checking every response against the contract. Needs Postgres |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled server |
| `npm run prisma:generate` | Regenerate the Prisma client |
| `npm run prisma:push` | Sync the database schema (same as `npx prisma db push`) |
