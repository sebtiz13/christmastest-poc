# syntax=docker/dockerfile:1
# Build from the repository root: docker build -f backend/Dockerfile .

FROM node:22-alpine AS deps
WORKDIR /app
# Every workspace manifest is needed for `npm ci` to match the lockfile.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --omit=dev --workspace backend --workspace shared --include-workspace-root=false \
  && npm cache clean --force

FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY shared ./shared
COPY backend/package.json ./backend/
COPY backend/src ./backend/src
COPY backend/data ./backend/data
COPY backend/scripts ./backend/scripts
WORKDIR /app/backend
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
# TypeScript runs through tsx (no build step); the playlists are read from data/playlists.
CMD ["node", "--import", "tsx", "src/server.ts"]
