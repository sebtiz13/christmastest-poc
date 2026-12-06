/**
 * Fill `deezerId` and `coverUrl` in data/playlist.json using the public Deezer API.
 *
 *   npm run playlist:resolve            # only tracks without deezerId
 *   npm run playlist:resolve -- --force # re-resolve every track
 *
 * The preview URL is not stored: Deezer preview links expire after ~30 minutes,
 * so the server fetches a fresh one right before each round.
 */
import { writeFile } from 'node:fs/promises';
import { createDeezerClient } from '../src/deezer.js';
import { DEFAULT_PLAYLIST_PATH, loadPlaylist } from '../src/playlist.js';

const force = process.argv.includes('--force');
const deezer = createDeezerClient({ timeoutMs: 8000 });
const tracks = await loadPlaylist();

let failures = 0;
for (const track of tracks) {
  if (track.deezerId && track.coverUrl && !force) continue;
  try {
    const found = await deezer.search(track.title, track.artist);
    if (!found) throw new Error('no match');
    track.deezerId = found.id;
    track.coverUrl = found.album?.cover_xl || found.album?.cover_big || track.coverUrl;
    track.previewUrl = '';
    console.log(`✓ ${track.title} - ${track.artist} → ${found.id} (${found.title} - ${found.artist?.name ?? '?'})`);
  } catch (err) {
    failures++;
    console.warn(`✗ ${track.title} - ${track.artist}: ${(err as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, 150)); // be gentle with the rate limit
}

await writeFile(DEFAULT_PLAYLIST_PATH, `${JSON.stringify(tracks, null, 2)}\n`);
console.log(`\nSaved ${tracks.length} tracks to ${DEFAULT_PLAYLIST_PATH} (${failures} unresolved).`);
