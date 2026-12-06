const ID_KEY = 'blindtest.playerId';
const NAME_KEY = 'blindtest.name';

/** UUID v4 that also works on plain http:// LAN addresses (no crypto.randomUUID there). */
function uuid(): string {
  if (typeof crypto.randomUUID === 'function' && window.isSecureContext) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function getPlayerId(): string {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = uuid();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export const storedName = {
  get: () => localStorage.getItem(NAME_KEY) ?? '',
  set: (name: string) => localStorage.setItem(NAME_KEY, name),
  clear: () => localStorage.removeItem(NAME_KEY),
};
