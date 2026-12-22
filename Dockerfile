# Stage 1: Build client and server
FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY client/package.json client/package-lock.json ./client/
COPY server/package.json server/package-lock.json ./server/

RUN npm --prefix client ci && npm --prefix server ci

COPY client ./client
COPY server ./server

RUN npm --prefix client run build && npm --prefix server run build

# Stage 2: Production runtime
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data
ENV TRUST_PROXY=true

# Install only server production dependencies
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev

# Copy compiled artifacts
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist

# Prepare writable data directory for SQLite and uploads
RUN mkdir -p /app/data/uploads && chown -R node:node /app

USER node

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server/dist/index.js"]
