FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json* ./server/
COPY server/shared ./server/shared
COPY server/services/identity-service ./server/services/identity-service
RUN cd server && (npm ci --omit=dev --workspaces --if-present || npm install --omit=dev --workspaces --if-present)
RUN mkdir -p /var/lib/healthhub/keys && chown node:node /var/lib/healthhub/keys
USER node
EXPOSE 3001
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=10 \
  CMD wget -qO- http://127.0.0.1:3001/health >/dev/null || exit 1
ENTRYPOINT ["node", "server/services/identity-service/with-keys.js"]
CMD ["node", "server/services/identity-service/index.js"]
