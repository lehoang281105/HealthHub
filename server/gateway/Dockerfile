FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json* ./server/
COPY server/gateway ./server/gateway
RUN cd server && (npm ci --omit=dev --workspaces --if-present || npm install --omit=dev --workspaces --if-present)
USER node
EXPOSE 8000
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=10 \
  CMD wget -qO- http://127.0.0.1:8000/health >/dev/null || exit 1
CMD ["node", "server/gateway/index.js"]
