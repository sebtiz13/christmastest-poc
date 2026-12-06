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

Variables : `PORT` (3000), `HOST` (0.0.0.0), `ROUNDS` (nombre de manches par défaut, 15),
`PLAYLISTS_DIR` (autre dossier de playlists), `LOG_LEVEL`.

## Playlists et audio

Chaque fichier de `backend/data/playlists/` est une playlist, choisie sur `/host` dans le lobby avec
le nombre de manches :

| Fichier | Playlist | Titres |
| --- | --- | --- |
| `noel.json` | 🎄 Noël | 20 |
| `annees-80.json` … `annees-2020.json` | Gros tubes en France par décennie (FR + international) | 100 chacune |
| `disney.json` | 🏰 Disney (VF) : « Chanson - Film » | 42 |
| `series.json` | 📺 Génériques : « Série - Interprète » | 49 |

Format : `{ "name", "order", "tracks": [{ id, title, artist, previewUrl, coverUrl, deezerId?, search?, jokes? }] }`.

`jokes` : 1 ou 2 réponses blagues (jeu de mots, référence à une pub…), par ex. `["Toutouyoutou", "118 218"]`
pour *Gym Tonic*. Quand un titre en a, l'une d'elles remplace un des mauvais choix du QCM (0 point).
Désactivable dans le lobby (« Réponses blagues dans le QCM »).
`title` et `artist` forment le libellé affiché (« Title - Artist ») ; `search` est une requête Deezer libre
quand le libellé n'est pas le titre de l'enregistrement (génériques). Pour ajouter une playlist, dépose
un nouveau fichier JSON dans le dossier.

Les extraits viennent de l'API publique Deezer (MP3 de 30 s, sans authentification). Leurs URLs
**expirent au bout d'environ 30 min** : le serveur appelle `GET https://api.deezer.com/track/{deezerId}`
juste avant chaque `audio:start` pour obtenir une URL fraîche (recherche par titre + artiste si pas de
`deezerId`). Pour figer les `deezerId` et les pochettes (recommandé : plus rapide en jeu, et permet de vérifier les
correspondances) :

```bash
npm run playlist:resolve                  # toutes les playlists, titres sans deezerId
npm run playlist:resolve -- disney        # une seule playlist
npm run playlist:resolve -- --force       # tout re-résoudre
```

Le script affiche ce que Deezer a trouvé pour chaque titre : vérifie surtout Disney (version française)
et les génériques, et corrige à la main le `deezerId` si besoin.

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
