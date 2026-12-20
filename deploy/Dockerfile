FROM node:24.18.0-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
FROM dependencies AS build
COPY client client
RUN npm run build
FROM node:24.18.0-bookworm-slim AS backend
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies /app/package*.json ./
COPY --from=dependencies /app/server/package.json server/
COPY --from=dependencies /app/client/package.json client/
RUN npm ci --workspace server --omit=dev && npm cache clean --force
COPY server/src server/src
USER node
CMD ["node","server/src/server.js"]
FROM nginxinc/nginx-unprivileged:stable-alpine AS edge
COPY --from=build /app/client/dist /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
