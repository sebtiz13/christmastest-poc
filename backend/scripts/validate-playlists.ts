/**
 * Check the songs of data/playlists/*.json against Deezer, one by one.
 *
 *   npm run playlist:validate                    # interactive, every playlist
 *   npm run playlist:validate -- disney noel     # only these playlists
 *   npm run playlist:validate -- --all           # also re-check songs already answered
 *   npm run playlist:validate -- --report        # no questions: list songs without any Deezer result
 *
 * For each song not yet validated, the script finds the Deezer recording, prints
 * a link to its 30s preview and asks whether it is the right one:
 *   y  valid        → "validate": true (skipped next time)
 *   n  not valid    → type a Deezer track id to try another recording, or leave
 *                     empty to mark it "validate": false (never played in a game)
 *   o  open the preview in the browser, then ask again
 *   s  skip for now, q  save and quit
 * Every answer is saved to the JSON file right away.
 */
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { Track } from '@blindtest/shared';
import { createDeezerClient, type DeezerTrack } from '../src/deezer.js';
import { loadPlaylists, type PlaylistFile } from '../src/playlist.js';

const args = process.argv.slice(2);
const all = args.includes('--all');
const reportOnly = args.includes('--report');
const only = args.filter((a) => !a.startsWith('--'));

const c = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
};

const deezer = createDeezerClient({ timeoutMs: 8000 });
const playlists = (await loadPlaylists()).filter((p) => only.length === 0 || only.includes(p.id));
if (playlists.length === 0) {
  console.error(`Aucune playlist trouvée pour : ${only.join(', ')}`);
  process.exit(1);
}

/** Write the playlist file, keeping its own metadata (name, order). */
async function save(playlist: PlaylistFile) {
  const raw = JSON.parse(await readFile(playlist.path, 'utf8')) as unknown;
  const content = Array.isArray(raw) ? playlist.tracks : { ...(raw as object), tracks: playlist.tracks };
  await writeFile(playlist.path, `${JSON.stringify(content, null, 2)}\n`);
}

async function find(track: Track): Promise<DeezerTrack | null> {
  try {
    if (track.deezerId) {
      const pinned = await deezer.getTrack(track.deezerId).catch(() => null);
      if (pinned?.preview) return pinned;
    }
    return await deezer.search(track);
  } catch (err) {
    console.log(c.red(`  Erreur Deezer : ${(err as Error).message}`));
    return null;
  }
}

function describe(found: DeezerTrack) {
  console.log(`  Deezer : ${c.bold(found.title)} - ${found.artist?.name ?? '?'}  ${c.dim(`(album « ${found.album?.title ?? '?'} »)`)}`);
  console.log(`  Extrait : ${found.preview || c.red('aucun extrait')}`);
  console.log(`  Page    : https://www.deezer.com/track/${found.id}`);
}

function openInBrowser(url: string) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

function apply(track: Track, found: DeezerTrack) {
  track.deezerId = found.id;
  track.coverUrl = found.album?.cover_xl || found.album?.cover_big || track.coverUrl;
  track.previewUrl = '';
}

// ------------------------------------------------------------------ report

if (reportOnly) {
  let missing = 0;
  for (const playlist of playlists) {
    const todo = playlist.tracks.filter((t) => all || t.validate === undefined);
    console.log(c.bold(`\n== ${playlist.name} (${todo.length} à vérifier)`));
    for (const track of todo) {
      const found = await find(track);
      if (!found?.preview) {
        missing++;
        console.log(c.red(`✗ ${track.title} - ${track.artist}`));
      }
      await new Promise((r) => setTimeout(r, 120)); // Deezer allows ~50 requests / 5s
    }
  }
  console.log(missing ? c.red(`\n${missing} titre(s) sans résultat.`) : c.green('\nTous les titres ont un extrait.'));
  process.exit(missing ? 1 : 0);
}

// ------------------------------------------------------------- interactive

const rl = createInterface({ input, output });
const closed = new AbortController();
rl.on('close', () => closed.abort());

/** Ask a question; null when the input is closed (Ctrl+D, end of a pipe). */
async function ask(question: string): Promise<string | null> {
  if (closed.signal.aborted) return null;
  try {
    return (await rl.question(question, { signal: closed.signal })).trim();
  } catch {
    return null;
  }
}
const stats = { valid: 0, invalid: 0, skipped: 0 };
let quit = false;

for (const playlist of playlists) {
  const todo = playlist.tracks.filter((t) => all || t.validate === undefined);
  if (todo.length === 0) continue;
  console.log(c.bold(`\n== ${playlist.name} : ${todo.length} titre(s) à vérifier`));

  for (const [i, track] of todo.entries()) {
    console.log(`\n${c.dim(`[${i + 1}/${todo.length}]`)} ${c.bold(`${track.title} - ${track.artist}`)}`);
    let found = await find(track);

    for (;;) {
      if (found?.preview) {
        describe(found);
      } else {
        console.log(c.red('  ✗ Aucun résultat avec extrait sur Deezer.'));
      }
      const choices = found?.preview ? '[y] valide  [n] non  [o] écouter  [s] passer  [q] quitter' : '[n] corriger  [s] passer  [q] quitter';
      const answer = (await ask(`  ${choices} > `))?.toLowerCase() ?? 'q';

      if (answer === 'o' && found?.preview) {
        openInBrowser(found.preview);
        continue;
      }
      if (answer === 'y' && found?.preview) {
        apply(track, found);
        track.validate = true;
        stats.valid++;
        console.log(c.green('  ✓ Validé'));
        break;
      }
      if (answer === 'n') {
        const id = await ask('  ID ou lien Deezer de la bonne version (vide = marquer invalide) > ');
        if (id === null) {
          quit = true;
          break;
        }
        const deezerId = Number(id.match(/(\d+)\/?$/)?.[1]);
        if (!id) {
          track.validate = false;
          stats.invalid++;
          console.log(c.yellow('  ✗ Marqué invalide : ce titre ne sera plus joué.'));
          break;
        }
        if (!deezerId) {
          console.log(c.red('  ID non reconnu.'));
          continue;
        }
        found = await deezer.getTrack(deezerId).catch(() => null);
        if (!found) console.log(c.red(`  Titre Deezer ${deezerId} introuvable.`));
        continue; // show the new recording and ask again
      }
      if (answer === 's') {
        stats.skipped++;
        break;
      }
      if (answer === 'q') {
        quit = true;
        break;
      }
    }
    await save(playlist);
    if (quit) break;
  }
  if (quit) break;
}

rl.close();
console.log(
  `\n${c.green(`${stats.valid} validé(s)`)}, ${c.yellow(`${stats.invalid} invalide(s)`)}, ${stats.skipped} passé(s). Résultats enregistrés dans les JSON.`,
);
