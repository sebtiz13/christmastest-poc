import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@blindtest/shared';

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** One socket per page, same origin (Vite proxies /socket.io to the backend in dev). */
export function createSocket(): GameSocket {
  return io({ transports: ['websocket', 'polling'], reconnectionDelayMax: 2000 });
}
