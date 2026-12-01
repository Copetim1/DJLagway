import{ Router, Response } from 'express';
import path from 'path';
import prisma from '../lib/prisma';
import{ requireAuth, AuthenticatedRequest } from '../middleware/auth';
import{ readAudioMetadata, AudioMetadata } from '../lib/audioMeta';
import{
  receiveAudioUpload,
  receiveRecordingUpload,
  removeFile,
  uploadedFilePath,
  UPLOADS_URL_PATH,
} from '../lib/uploads';

const router = Router();

// GET /tracks/starter - public: the starter library, no login needed
router.get('/starter', async (_req, res: Response) =>{
  try{
    const tracks = await prisma.track.findMany({
      where:{ ownerId: null },
      orderBy:{ title: 'asc' },
    });

    return res.status(200).json(tracks);
  } catch (error){
    return res.status(500).json({ error: 'Failed to fetch starter tracks' });
  }
});

// GET /tracks - returns the starter library + the logged-in user's uploads, and the mix
// recordings they added to the library. Recordings only in the journal are left out.
router.get('/', requireAuth, async (req: AuthenticatedRequest, res: Response) =>{
  try{
    const userId = req.user!.userId;

    const tracks = await prisma.track.findMany({
      where:{
        OR: [
         { ownerId: userId, inLibrary: true }, // User's own uploads and library mixes
         { ownerId: null },         // Starter library
        ],
      },
      orderBy:{ title: 'asc' },
    });

    return res.status(200).json(tracks);
  } catch (error){
    return res.status(500).json({ error: 'Failed to fetch tracks' });
  }
});

const TITLE_MAX = 200;

/** Optional text field from the upload form, trimmed and capped. */
function textField(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, TITLE_MAX);
  return trimmed || undefined;
}

// POST /tracks/recording - multipart form: "file" (the MediaRecorder output, 100MB max),
// "mixSessionId", "duration" (whole seconds; recorder files often carry none) and an
// optional "title". The recording becomes a "mix" track that is only in the journal until
// the user adds it to the library.
router.post('/recording', requireAuth, receiveRecordingUpload, async (req: AuthenticatedRequest, res: Response) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ error: 'Upload a WebM, Ogg or MP4 recording in the "file" field' });
  }
  const reject = async (status: number, error: string) => {
    await removeFile(file.path);
    return res.status(status).json({ error });
  };

  const userId = req.user!.userId;
  const mixSessionId = req.body?.mixSessionId;
  const duration = Number(req.body?.duration);
  if (typeof mixSessionId !== 'string' || !mixSessionId) {
    return reject(400, 'mixSessionId is required');
  }
  if (!Number.isInteger(duration) || duration < 1) {
    return reject(400, 'duration must be a whole number of seconds, at least 1');
  }

  try {
    const session = await prisma.mixSession.findFirst({
      where: { id: mixSessionId, userId },
      include: { trackA: true, trackB: true, recording: true, user: true },
    });
    if (!session) return reject(404, 'Mix session not found');
    if (session.recording) return reject(409, 'This mix session already has a recording');

    const track = await prisma.track.create({
      data: {
        title: textField(req.body?.title) ?? `${session.trackA.title} × ${session.trackB.title}`.slice(0, TITLE_MAX),
        artist: session.user.username,
        duration,
        fileUrl: `${UPLOADS_URL_PATH}/${file.filename}`,
        ownerId: userId,
        source: 'mix',
        inLibrary: false,
        mixSessionId,
      },
    });
    return res.status(201).json(track);
  } catch (error: any) {
    // Two uploads for one session at once: the unique mixSessionId catches the second.
    if (error?.code === 'P2002') return reject(409, 'This mix session already has a recording');
    return reject(500, 'Failed to save the recording');
  }
});

// POST /tracks (what the Library page calls) or POST /tracks/upload - multipart form:
// "file" (MP3 or WAV, 20MB max), optional "title" and "artist" in any order.
router.post(['/', '/upload'], requireAuth, receiveAudioUpload, async (req: AuthenticatedRequest, res: Response) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ error: 'Upload an MP3 or WAV file in the "file" field' });
  }

  // The extension and MIME type come from the client, so parse the file to confirm it is audio.
  let metadata: AudioMetadata;
  try {
    metadata = await readAudioMetadata(file.path);
  } catch {
    await removeFile(file.path);
    return res.status(400).json({ error: 'File is not a readable MP3 or WAV' });
  }

  const duration = Math.round(metadata.duration ?? 0);
  if (!duration) {
    await removeFile(file.path);
    return res.status(400).json({ error: 'Could not read the length of this file' });
  }

  try {
    const track = await prisma.track.create({
      data: {
        title: textField(req.body?.title) ?? metadata.title ?? path.parse(file.originalname).name,
        artist: textField(req.body?.artist) ?? metadata.artist ?? 'Unknown artist',
        album: metadata.album,
        duration,
        fileUrl: `${UPLOADS_URL_PATH}/${file.filename}`,
        ownerId: req.user!.userId,
      },
    });

    return res.status(201).json(track);
  } catch (error) {
    await removeFile(file.path);
    return res.status(500).json({ error: 'Failed to save uploaded track' });
  }
});

// GET /tracks/:id - one of the user's own tracks or a starter track.
// Someone else's track is a 404, not a 403, so ids can't be probed.
router.get('/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const track = await prisma.track.findFirst({
      where: {
        id: req.params.id,
        OR: [{ ownerId: req.user!.userId }, { ownerId: null }],
      },
    });

    if (!track) {
      return res.status(404).json({ error: 'Track not found' });
    }
    return res.status(200).json(track);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to fetch track' });
  }
});

// PATCH /tracks/:id - rename one of your uploads or mixes, or (mixes only) add it to or
// remove it from the library with inLibrary. Send only the fields to change.
router.patch('/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Request body must be an object' });
  }
  const { title, inLibrary } = req.body;
  const data: { title?: string; inLibrary?: boolean } = {};

  if (title !== undefined) {
    const trimmed = typeof title === 'string' ? title.trim() : '';
    if (!trimmed || trimmed.length > TITLE_MAX) {
      return res.status(400).json({ error: `title must be 1 to ${TITLE_MAX} characters` });
    }
    data.title = trimmed;
  }
  if (inLibrary !== undefined) {
    if (typeof inLibrary !== 'boolean') {
      return res.status(400).json({ error: 'inLibrary must be a boolean' });
    }
    data.inLibrary = inLibrary;
  }

  try {
    const track = await prisma.track.findUnique({ where: { id: req.params.id } });
    if (track && track.ownerId === null) {
      return res.status(403).json({ error: 'Starter tracks cannot be changed' });
    }
    if (!track || track.ownerId !== req.user!.userId) {
      return res.status(404).json({ error: 'Track not found' });
    }
    if (data.inLibrary !== undefined && track.source !== 'mix') {
      return res.status(400).json({ error: 'Only mix recordings can be added to or removed from the library' });
    }

    const updated = await prisma.track.update({ where: { id: track.id }, data });
    return res.status(200).json(updated);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to update track' });
  }
});

// DELETE /tracks/:id - owner only. Also deletes the audio file and, through the schema's
// cascade, any mix sessions that used this track, along with their recordings.
router.delete('/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const track = await prisma.track.findUnique({ where: { id: req.params.id } });

    if (track && track.ownerId === null) {
      return res.status(403).json({ error: 'Starter tracks cannot be deleted' });
    }
    if (!track || track.ownerId !== req.user!.userId) {
      return res.status(404).json({ error: 'Track not found' });
    }

    // Recordings of the sessions this delete cascades to lose their rows too; collect
    // their files first.
    const recordings = await prisma.track.findMany({
      where: { mixSession: { OR: [{ trackAId: track.id }, { trackBId: track.id }] } },
      select: { fileUrl: true },
    });

    await prisma.track.delete({ where: { id: track.id } });

    // The rows are gone either way; a leftover file is logged rather than failing the request.
    for (const fileUrl of [track.fileUrl, ...recordings.map((r) => r.fileUrl)]) {
      try {
        await removeFile(uploadedFilePath(fileUrl));
      } catch (error) {
        console.error(`Deleted track ${track.id} but could not remove ${fileUrl}:`, error);
      }
    }

    return res.status(204).send();
  } catch (error) {
    return res.status(500).json({ error: 'Failed to delete track' });
  }
});

export default router;
