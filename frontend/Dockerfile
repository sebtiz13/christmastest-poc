# syntax=docker/dockerfile:1
# Build from the repository root: docker build -f frontend/Dockerfile .

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace frontend --workspace shared --include-workspace-root=false
COPY tsconfig.base.json ./
COPY shared ./shared
COPY frontend ./frontend
RUN npm run build --workspace frontend

# Static files only: /socket.io and /api are routed to the backend by the Ingress.
FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY frontend/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
