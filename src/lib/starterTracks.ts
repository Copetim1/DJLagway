import prisma from './prisma';

export const STARTER_TRACKS_URL_PATH = '/starter-tracks';

// The starter library every user sees. Files live in <repo>/starter-tracks.
// To add one: drop the MP3 in that folder and add an entry here with a new, fixed id.
// Ids must never change, since mix sessions reference them.
const STARTER_TRACKS = [
  {
    id: 'starter-boom-bap-old-school-hip-hop-beat',
    title: 'Boom Bap Old School Hip-Hop Beat',
    artist: 'Alex Morgan',
    duration: 130,
    file: 'Alex Morgan - Boom Bap Old School Hip-Hop Beat.mp3',
  },
  {
    id: 'starter-phonk-for-video',
    title: 'Phonk for Video',
    artist: 'Lite Saturation',
    duration: 90,
    file: 'Lite Saturation - Phonk for Video.mp3',
  },
  {
    id: 'starter-clarity',
    title: 'Clarity',
    artist: 'Mr Smith',
    album: 'A New Roar',
    duration: 105,
    file: 'Mr Smith - Clarity.mp3',
  },
  {
    id: 'starter-game',
    title: 'Game',
    artist: 'Play House',
    album: 'Songs',
    duration: 188,
    file: 'Play House - Game.mp3',
  },
  {
    id: 'starter-phonk-mix',
    title: 'Phonk Mix',
    artist: 'VibeDepot',
    duration: 157,
    file: 'VibeDepot - Phonk Mix.mp3',
  },
  // Added 2026-12-01. These files carry no artist tags; update the artist when known
  // (changing title/artist is safe, changing an id is not).
  { id: 'starter-background', title: 'Background', artist: 'Unknown Artist', duration: 49, file: 'Background.mp3' },
  { id: 'starter-brazilian-phonk-pt-1', title: 'Brazilian Phonk Pt. 1', artist: 'Unknown Artist', duration: 44, file: 'BrazilianPhonkPt1..mp3' },
  { id: 'starter-brazilian-phonk-pt-2', title: 'Brazilian Phonk Pt. 2', artist: 'Unknown Artist', duration: 66, file: 'BrazilianPhonkPt2.mp3' },
  { id: 'starter-brazilian-phonk-pt-3', title: 'Brazilian Phonk Pt. 3', artist: 'Unknown Artist', duration: 96, file: 'BrazilianPhonkPt3.mp3' },
  { id: 'starter-brazilian-phonk-pt-4', title: 'Brazilian Phonk Pt. 4', artist: 'Unknown Artist', duration: 54, file: 'BrazilianPhonkPt4.mp3' },
  { id: 'starter-brazilian-phonk-pt-5', title: 'Brazilian Phonk Pt. 5', artist: 'Unknown Artist', duration: 59, file: 'BrazilianPhonkPt5.mp3' },
  { id: 'starter-brazilian-phonk-pt-6', title: 'Brazilian Phonk Pt. 6', artist: 'Unknown Artist', duration: 34, file: 'BrazilianPhonkPt6.mp3' },
  { id: 'starter-brazilian-phonk-pt-7', title: 'Brazilian Phonk Pt. 7', artist: 'Unknown Artist', duration: 77, file: 'BrazilianPhonkPt7.mp3' },
  { id: 'starter-hip-hop', title: 'Hip Hop', artist: 'Unknown Artist', duration: 33, file: 'HipHop.mp3' },
  { id: 'starter-rap', title: 'Rap', artist: 'Unknown Artist', duration: 54, file: 'Rap.mp3' },
  { id: 'starter-rap-beat', title: 'Rap Beat', artist: 'Unknown Artist', duration: 46, file: 'RapBeat.mp3' },
  { id: 'starter-synth-pop', title: 'Synth Pop', artist: 'Unknown Artist', duration: 142, file: 'SynthPop.mp3' },
  { id: 'starter-trap-beat', title: 'Trap Beat', artist: 'Unknown Artist', duration: 39, file: 'TrapBeat.mp3' },
  { id: 'starter-trap-beat-2', title: 'Trap Beat 2', artist: 'Unknown Artist', duration: 106, file: 'TrapBeat2.mp3' },
  { id: 'starter-indie-folk', title: 'Indie Folk', artist: 'Jonas Blakewood', duration: 43, file: 'jonasblakewood-indie-folk-619518.mp3' },
];

// Safe to run on every boot: upserts by fixed id, so restarts never duplicate tracks.
export async function seedStarterTracks() {
  for (const { file, ...track } of STARTER_TRACKS) {
    const data = {
      ...track,
      fileUrl: `${STARTER_TRACKS_URL_PATH}/${encodeURIComponent(file)}`,
      ownerId: null,
    };
    await prisma.track.upsert({ where: { id: track.id }, create: data, update: data });
  }
  console.log(`Starter library ready (${STARTER_TRACKS.length} tracks).`);
}
