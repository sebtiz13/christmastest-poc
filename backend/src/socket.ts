import type { Server, Socket } from 'socket.io';
import type { ClientToServerEvents, GameSettings, ServerToClientEvents } from '@blindtest/shared';
import type { Game } from './game/Game.js';

interface SocketData {
  role?: 'host' | 'player';
  playerId?: string;
}

export type BlindTestServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type BlindTestSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const HOSTS = 'hosts';

/** Wire the single in-memory room to Socket.io. */
export function attachGame(io: BlindTestServer, game: Game): void {
  const broadcastState = () => {
    io.to(HOSTS).emit('room:state', game.hostState());
    for (const socket of io.sockets.sockets.values()) {
      const playerId = socket.data.playerId;
      if (socket.data.role === 'player' && playerId) socket.emit('room:state', game.playerState(playerId));
    }
  };

  game.setNotifier({
    stateChanged: broadcastState,
    audioStart: (payload) => io.to(HOSTS).emit('audio:start', payload),
    audioStop: () => io.to(HOSTS).emit('audio:stop'),
    reveal: (payload) => io.emit('round:reveal', payload),
  });

  io.on('connection', (socket: BlindTestSocket) => {
    const hostOnly =
      <A extends unknown[]>(fn: (...args: A) => void) =>
      (...args: A) => {
        if (socket.data.role === 'host') fn(...args);
      };

    socket.on('host:join', () => {
      socket.data.role = 'host';
      void socket.join(HOSTS);
      socket.emit('room:state', game.hostState());
    });
    socket.on(
      'host:configure',
      hostOnly((settings: Partial<GameSettings>) => game.configure(settings ?? {})),
    );
    socket.on('host:startGame', hostOnly(() => game.startGame()));
    socket.on('host:nextRound', hostOnly(() => game.nextRound()));
    socket.on('host:restartRound', hostOnly(() => game.restartRound()));
    socket.on('host:skipRound', hostOnly(() => game.skipRound()));
    socket.on('host:newGame', hostOnly(() => game.newGame()));
    socket.on(
      'host:audioPlaying',
      hostOnly((payload: { roundIndex: number; remainingMs: number }) =>
        game.audioPlaying(Number(payload?.roundIndex), Number(payload?.remainingMs)),
      ),
    );
    socket.on(
      'host:audioEnded',
      hostOnly((payload?: { roundIndex: number }) => game.audioEnded(payload?.roundIndex)),
    );

    socket.on('player:join', (payload) => {
      if (socket.data.role === 'player' && socket.data.playerId) return; // already joined on this socket
      const playerId = String(payload?.playerId ?? '');
      const result = game.joinPlayer(playerId, String(payload?.name ?? ''));
      if (!result.ok) {
        socket.emit('player:error', { message: result.error });
        return;
      }
      socket.data.role = 'player';
      socket.data.playerId = playerId;
      socket.emit('room:state', game.playerState(playerId));
    });

    socket.on('qcm:answer', (payload) => {
      const playerId = socket.data.playerId;
      if (!playerId || !payload) return;
      if (!game.submitAnswer(playerId, Number(payload.roundIndex), String(payload.choiceId))) {
        socket.emit('room:state', game.playerState(playerId));
      }
    });

    socket.on('disconnect', () => {
      if (socket.data.role === 'player' && socket.data.playerId) game.disconnectPlayer(socket.data.playerId);
    });
  });
}
