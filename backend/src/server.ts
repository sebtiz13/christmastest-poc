import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { Server } from 'socket.io';
import { Game } from './game/Game.js';
import { createDeezerClient } from './deezer.js';
import { loadPlaylists } from './playlist.js';
import { attachGame, type BlindTestServer } from './socket.js';

const FRONTEND_DIST = fileURLToPath(new URL('../../frontend/dist', import.meta.url));

export interface BuildOptions {
  game: Game;
  serveFrontend?: boolean;
}

export async function buildServer({ game, serveFrontend = true }: BuildOptions) {
  const app: FastifyInstance = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

  // LAN addresses so the TV can build a QR code reachable from the phones.
  app.get('/api/info', async () => ({ lanAddresses: lanAddresses() }));
  // Probed every few seconds by Kubernetes: keep it out of the logs.
  app.get('/api/health', { logLevel: 'warn' }, async () => ({ ok: true }));

  if (serveFrontend && existsSync(FRONTEND_DIST)) {
    await app.register(fastifyStatic, { root: FRONTEND_DIST });
    // SPA fallback for /host and /play.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api') && !req.url.startsWith('/socket.io')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  const io: BlindTestServer = new Server(app.server, { cors: { origin: true } });
  attachGame(io, game);
  app.addHook('onClose', async () => {
    game.dispose();
    await io.close();
  });

  return { app, io };
}

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && net.family === 'IPv4' && !net.internal)
    .map((net) => net!.address);
}

async function main() {
  const playlists = await loadPlaylists(process.env.PLAYLISTS_DIR);
  const deezer = createDeezerClient();
  const maxRounds = process.env.ROUNDS ? Number(process.env.ROUNDS) : 15;
  const game = new Game({ playlists, maxRounds, prepareTrack: (track) => deezer.refreshTrack(track) });
  const { app } = await buildServer({ game });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
  app.log.info(`Blind test ready: /host on the TV, /play on the phones (${playlists.length} playlists loaded)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
