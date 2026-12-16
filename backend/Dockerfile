# Bleiben API. The same image runs the API (default) or the job worker:
#   docker build -t bleiben-api backend
#   docker run --env-file backend/.env -p 8000:8000 bleiben-api
#   docker run --env-file backend/.env bleiben-api node src/worker.js
# Several API containers: set RUN_JOBS=0 on them and run one worker container.
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY scripts ./scripts

USER node
EXPOSE 8000

# Liveness only: never restart a container because the database blipped.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-8000}/api/livez" >/dev/null || exit 1

CMD ["node", "src/index.js"]
