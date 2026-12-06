# 🎄 Blind Test V1

Blind test musical multijoueur (5 à 10 joueurs) jouable en LAN ou sur internet :

- **`/host`** : écran TV (lecture audio, QR code, manches, classement, admin) ;
- **`/play`** : écran smartphone (pseudo, QCM à 4 choix).

## Démarrer

```bash
npm install
npm run dev          # backend :3000 + frontend Vite :5173 (proxy /socket.io et /api)
```

Ouvre `http://localhost:5173/host` sur la TV ; les joueurs scannent le QR code
(il pointe vers l'IP LAN de la machine, pas `localhost`).

Production, un seul port :

```bash
npm run build && npm start   # http://<ip>:3000/host
```

Variables : `PORT` (3000), `HOST` (0.0.0.0), `ROUNDS` (limite de manches, défaut = toute la playlist),
`PLAYLIST_PATH` (autre fichier JSON), `LOG_LEVEL`.

## Playlist et audio

`backend/data/playlist.json` : 15 à 20 titres `{ id, title, artist, previewUrl, coverUrl, deezerId? }`.

Les extraits viennent de l'API publique Deezer (MP3 de 30 s, sans authentification). Leurs URLs
**expirent au bout d'environ 30 min** : le serveur appelle `GET https://api.deezer.com/track/{deezerId}`
juste avant chaque `audio:start` pour obtenir une URL fraîche (recherche par titre + artiste si pas de
`deezerId`). Pour figer les `deezerId` et les pochettes :

```bash
npm run playlist:resolve            # titres sans deezerId
npm run playlist:resolve -- --force # tout re-résoudre
```

Si un extrait ne peut pas être lu, `/host` affiche une alerte avec « Passer la manche ».

## Vérifications

```bash
npm run typecheck   # shared + backend (tsc) + frontend (vue-tsc)
npm test            # Vitest : transitions, scores, restart, déconnexions, protocole Socket.io
```

## Architecture

```
shared/    types du protocole Socket.io + constantes (32 s, 15 s, barème)
backend/   Fastify + Socket.io ; src/game/Game.ts = machine d'états pure (testée avec fake timers)
frontend/  Vue 3 + Vite ; views/HostView.vue, views/PlayView.vue
```

États serveur : `LOBBY → PLAYING_QCM → REVEAL → … → FINISHED` (salle unique en mémoire).

- Une manche se termine quand tous les joueurs éligibles ont répondu, sur `host:audioEnded`, ou après 32 s.
- Barème : 2 pts au premier bon (ordre d'arrivée de `qcm:answer`), 1 pt aux suivants, 0 sinon ;
  stocké dans `scores[roundIndex][playerId]`.
- Joueur déconnecté sans avoir répondu : « en attente » 15 s puis « absent » ; il revient à la manche suivante.
- `/host` rafraîchi : resynchronisation complète, l'audio reprend à la bonne position.

Événements : `host:join`, `host:startGame`, `host:nextRound`, `host:restartRound`, `host:skipRound`,
`host:audioEnded`, `host:newGame`, `player:join`, `qcm:answer` → `room:state`, `audio:start`,
`audio:stop`, `round:reveal`, `player:error`.
