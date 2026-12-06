/**
 * Fill `deezerId` and `coverUrl` in data/playlists/*.json using the public Deezer API.
 *
 *   npm run playlist:resolve                  # every playlist, only tracks without deezerId
 *   npm run playlist:resolve -- annees-80     # one playlist (file name without .json)
 *   npm run playlist:resolve -- --force       # re-resolve every track
 *
 * The preview URL is not stored: Deezer preview links expire after ~30 minutes,
 * so the server fetches a fresh one right before each round.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createDeezerClient } from '../src/deezer.js';
import { loadPlaylists } from '../src/playlist.js';

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));
const deezer = createDeezerClient({ timeoutMs: 8000 });
const playlists = (await loadPlaylists()).filter((p) => only.length === 0 || only.includes(p.id));

let failures = 0;
for (const playlist of playlists) {
  console.log(`\n== ${playlist.name} (${playlist.tracks.length} titres)`);
  for (const track of playlist.tracks) {
    if (track.deezerId && track.coverUrl && !force) continue;
    try {
      const found = await deezer.search(track);
      if (!found) throw new Error('aucun résultat');
      track.deezerId = found.id;
      track.coverUrl = found.album?.cover_xl || found.album?.cover_big || track.coverUrl;
      track.previewUrl = '';
      console.log(`✓ ${track.title} - ${track.artist} → ${found.id} (${found.title} - ${found.artist?.name ?? '?'}, album « ${found.album?.title ?? '?'} »)`);
    } catch (err) {
      failures++;
      console.warn(`✗ ${track.title} - ${track.artist}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 150)); // Deezer allows ~50 requests / 5s
  }
  // Keep the file's own metadata (name, order), only replace the tracks.
  const raw = JSON.parse(await readFile(playlist.path, 'utf8')) as unknown;
  const content = Array.isArray(raw) ? playlist.tracks : { ...(raw as object), tracks: playlist.tracks };
  await writeFile(playlist.path, `${JSON.stringify(content, null, 2)}\n`);
}
console.log(`\nTerminé : ${failures} titre(s) non trouvé(s). Corrige le titre ou l'artiste dans le JSON, ou ajoute un "deezerId" à la main.`);
