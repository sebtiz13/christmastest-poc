import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  HostState,
  PlayerState,
  RevealPayload,
  ServerToClientEvents,
  Track,
} from '@blindtest/shared';
import { Game } from '../src/game/Game.js';
import { buildServer } from '../src/server.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

const tracks: Track[] = Array.from({ length: 5 }, (_, i) => ({
  id: `t${i}`,
  title: `Title ${i}`,
  artist: `Artist ${i}`,
  previewUrl: `https://cdn.example/${i}.mp3`,
  coverUrl: '',
}));

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start() {
  const game = new Game({ tracks, maxRounds: 2 });
  const { app } = await buildServer({ game, serveFrontend: false });
  app.log.level = 'silent';
  await app.listen({ port: 0, host: '127.0.0.1' });
  cleanups.push(() => app.close());
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const client = (): Client => {
    const socket: Client = connect(url, { transports: ['websocket'], forceNew: true });
    cleanups.push(() => void socket.close());
    return socket;
  };
  return { game, client };
}

function next<E extends keyof ServerToClientEvents>(
  socket: Client,
  event: E,
  match: (...args: Parameters<ServerToClientEvents[E]>) => boolean = () => true,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve) => {
    const handler = (...args: Parameters<ServerToClientEvents[E]>) => {
      if (!match(...args)) return;
      socket.off(event, handler as never);
      resolve(args[0]);
    };
    socket.on(event, handler as never);
  });
}

describe('socket protocol', () => {
  it('plays a round end to end with role-specific snapshots', async () => {
    const { game, client } = await start();
    const host = client();
    const hostLobby = next(host, 'room:state', (s) => s.role === 'host');
    host.emit('host:join');
    expect(((await hostLobby) as HostState).phase).toBe('LOBBY');

    const phone = client();
    const joined = next(phone, 'room:state');
    phone.emit('player:join', { playerId: 'p1', name: '  Alice  ' });
    expect(((await joined) as PlayerState).me).toMatchObject({ id: 'p1', name: 'Alice' });

    const audio = next(host, 'audio:start');
    const playing = next(phone, 'room:state', (s) => s.phase === 'PLAYING_QCM');
    host.emit('host:startGame');
    expect(await audio).toEqual({ previewUrl: game.currentTrack!.previewUrl, roundIndex: 0 });
    const state = (await playing) as PlayerState;
    expect(state.choices).toHaveLength(4);

    const reveal = next(host, 'round:reveal');
    const stop = next(host, 'audio:stop');
    phone.emit('qcm:answer', { roundIndex: 0, choiceId: game.currentTrack!.id });
    const payload = (await reveal) as RevealPayload;
    await stop;
    expect(payload.roundScores).toEqual([
      { playerId: 'p1', name: 'Alice', points: 10, basePoints: 10, bonuses: [], correct: true, answered: true },
    ]);
  });

  it('ignores host commands from a player socket', async () => {
    const { game, client } = await start();
    const phone = client();
    const joined = next(phone, 'room:state');
    phone.emit('player:join', { playerId: 'p1', name: 'Alice' });
    await joined;
    phone.emit('host:startGame');
    await new Promise((r) => setTimeout(r, 50));
    expect(game.phase).toBe('LOBBY');
  });

  it('rejects a join without a nickname', async () => {
    const { client } = await start();
    const phone = client();
    const error = next(phone, 'player:error');
    phone.emit('player:join', { playerId: 'p1', name: '   ' });
    expect((await error).message).toBeTruthy();
  });
});
