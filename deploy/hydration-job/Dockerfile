# Production hydration job. build-image.sh sends only the files copied here.
FROM node:22-bookworm-slim
WORKDIR /app
COPY deploy/hydration-job/package.json deploy/hydration-job/package-lock.json ./deploy/hydration-job/
RUN npm ci --omit=dev --prefix deploy/hydration-job
COPY . .
USER node
ENTRYPOINT ["node", "deploy/hydration-job/run.mjs"]
