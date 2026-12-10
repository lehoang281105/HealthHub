FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json* ./
COPY server/shared ./server/shared
COPY server/services/medical-record-service ./server/services/medical-record-service
RUN cd server && npm install --omit=dev --workspaces --include-workspace-root \
    || npm install --omit=dev
USER node
CMD ["node", "server/services/medical-record-service/index.js"]
