FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json* ./
COPY server/gateway ./server/gateway
RUN cd server && npm install --omit=dev --workspaces --include-workspace-root \
    || npm install --omit=dev
USER node
EXPOSE 8000
CMD ["node", "server/gateway/index.js"]
