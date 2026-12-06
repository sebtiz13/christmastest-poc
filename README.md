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

Chaque fichier de `backend/data/playlists/` est une playlist. Dans le lobby de `/host`, on en coche
une ou plusieurs (bouton « 🔀 Toutes »), mélangées ensemble ; les mauvaises réponses viennent toujours de
la playlist du titre joué. On y choisit aussi l'enchaînement des manches (automatique 10 s après la
révélation par défaut, ou au clic) et le nombre de manches :

| Fichier | Playlist | Titres |
| --- | --- | --- |
| `noel.json` | 🎄 Noël | 20 |
| `annees-80.json` … `annees-2020.json` | Gros tubes en France par décennie (FR + international) | 100 chacune |
| `disney.json` | 🏰 Disney (VF) : « Chanson - Film » | 42 |
| `series.json` | 📺 Génériques : « Série - Interprète » | 49 |

Format : `{ "name", "order", "tracks": [{ id, title, artist, previewUrl, coverUrl, deezerId?, search?, jokes?, validate? }] }`.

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

### Valider les titres (CLI interactif)

```bash
npm run playlist:validate                  # toutes les playlists
npm run playlist:validate -- disney noel   # seulement celles-ci
npm run playlist:validate -- --all         # revérifier aussi les titres déjà validés
npm run playlist:validate -- --report      # sans questions : liste les titres sans résultat Deezer
```

Pour chaque titre sans `validate`, le script affiche la version trouvée sur Deezer (titre, artiste, album),
le lien de l'extrait et de la page Deezer, puis demande : `y` valide, `n` pas la bonne version (colle
l'ID ou le lien Deezer de la bonne, ou laisse vide pour la marquer invalide), `o` ouvrir l'extrait dans le
navigateur, `s` passer, `q` quitter. Chaque réponse est enregistrée aussitôt dans le JSON :
`"validate": true` (ignoré la prochaine fois) ou `false` (jamais joué en partie).

## Anti-veille

`/host` et `/play` demandent un *Screen Wake Lock* pour que la TV et les téléphones ne se mettent pas en
veille. L'API n'existe qu'en contexte sécurisé (https ou localhost) : sur une adresse LAN en `http://`,
un repli (NoSleep.js, vidéo muette en boucle) s'active au premier appui sur l'écran.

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
- Barème dégressif selon l'ordre d'arrivée des bonnes réponses (`qcm:answer`) : 10 pts pour la première,
  9 pour la deuxième… jusqu'à 1 pt minimum ; 0 pour une mauvaise réponse ou sans réponse ;
- Bonus et malus (désactivables dans le lobby) :
  - 🌟 **Manche dorée** : une manche tirée au hasard (jamais la 1re) compte double, annoncée sur la TV ;
  - 🔥 **Série** : +2 pts à chaque bonne réponse à partir de la 3e d'affilée ;
  - 🦸 **Seul contre tous** : +5 pts si un seul joueur trouve (2 joueurs minimum) ;
  - 🚀 **Bonus remontée** : +1 pt sur une bonne réponse pour les 2 derniers du classement (3 joueurs
    minimum, s'ils sont derrière le premier) ;
  - 🥶 **Ratés d'affilée** : −2 pts toutes les 3 manches d'affilée sans bonne réponse (mauvaise ou pas de
    réponse), sauf pour le dernier du classement ; le score ne descend jamais sous 0 ;
  stocké dans `scores[roundIndex][playerId]`.
- Joueur déconnecté sans avoir répondu : « en attente » 15 s puis « absent » ; il revient à la manche suivante.
- `/host` rafraîchi : resynchronisation complète, l'audio reprend à la bonne position.

Événements : `host:join`, `host:startGame`, `host:nextRound`, `host:restartRound`, `host:skipRound`,
`host:audioEnded`, `host:newGame`, `player:join`, `qcm:answer` → `room:state`, `audio:start`,
`audio:stop`, `round:reveal`, `player:error`.

## Docker et Kubernetes

### Images

Deux images, construites depuis la racine du dépôt :

```bash
docker build -f backend/Dockerfile -t blindtest-backend .    # Node 22, port 3000 (Socket.io + /api)
docker build -f frontend/Dockerfile -t blindtest-frontend .  # nginx non-root, port 8080 (fichiers statiques)
```

Le frontend ne sert que les fichiers statiques : `/socket.io` et `/api` sont routés vers le backend par l'Ingress.
Les deux tournent en utilisateur non-root avec un système de fichiers en lecture seule (+ `/tmp` en écriture).

### CI (`.github/workflows/ci.yml`)

| Événement | Ce qui est fait |
| --- | --- |
| Pull request | tests, typecheck, `helm lint`, build des images (sans publication) |
| Push sur `main` | idem + images publiées en `:main` et `:sha-…` |
| Release GitHub `vX.Y.Z` publiée | images `:X.Y.Z`, `:X.Y`, `:latest` + chart Helm `X.Y.Z` sur `oci://ghcr.io/<owner>/charts/blindtest` |

Images : `ghcr.io/sebtiz13/christmastest-poc-backend` et `ghcr.io/sebtiz13/christmastest-poc-frontend`
(amd64 + arm64). Les paquets ghcr.io sont privés à leur création : rends-les publics dans
*Packages → Package settings*, ou ajoute un secret de pull (voir `imagePullSecrets` et `secretRef`).

### Chart Helm (`deploy/helm/blindtest`)

Deployments + Services backend et frontend, Ingress (`/socket.io` et `/api` → backend, `/` → frontend),
`DNSEndpoint` external-dns optionnel. Le backend garde la partie en mémoire : il tourne toujours en
**un seul pod** (stratégie `Recreate`). Valeurs principales :

```yaml
ingress:
  className: nginx
  host: blindtest.example.com
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"   # WebSocket
  tls:
    enabled: true          # https = Screen Wake Lock disponible sur les téléphones
dnsEndpoint:
  enabled: true
  targets: [203.0.113.10]  # IP du load balancer de l'ingress
backend:
  env:
    ROUNDS: "15"
  playlists:
    existingConfigMap: ""  # ConfigMap de fichiers <id>.json pour remplacer les playlists
```

### Flux (`deploy/flux`)

`HelmRepository` (OCI, `oci://ghcr.io/sebtiz13/charts`) + `HelmRelease` avec `version: ">=0.1.0"` :
à chaque release GitHub, la CI publie une nouvelle version de la chart (dont `appVersion` = tag des
images) et Flux la déploie tout seul dans les 10 minutes. Adapte les `values` (hôte, IP), puis ajoute
le dossier à ton dépôt Flux (il contient un `kustomization.yaml`).

Pour publier une version : crée une release GitHub avec un tag `v1.0.0`.
