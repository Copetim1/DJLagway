/**
 * Shared audio test helpers. music-metadata is ESM-only and Jest runs CommonJS, so tests
 * replace src/lib/audioMeta with fakeAudioMeta:
 *
 *   jest.mock('../src/lib/audioMeta', () => require('./audioFixtures').fakeAudioMeta);
 */
import fs from 'fs';

/** Times WAV files from their header and rejects anything else, like a parse failure would. */
export const fakeAudioMeta = {
  readAudioMetadata: jest.fn(async (filePath: string) => {
    const bytes = fs.readFileSync(filePath);
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Unsupported file');
    }
    const byteRate = bytes.readUInt32LE(28);
    const dataSize = bytes.readUInt32LE(40);
    return { duration: dataSize / byteRate, title: undefined, artist: undefined };
  }),
};

/** A valid 16-bit mono PCM WAV of silence. */
export function silentWav(seconds: number, sampleRate = 8000): Buffer {
  const dataSize = seconds * sampleRate * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16); // fmt chunk size
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); // byte rate
  wav.writeUInt16LE(2, 32); // block align
  wav.writeUInt16LE(16, 34); // bits per sample
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataSize, 40);
  return wav;
}
