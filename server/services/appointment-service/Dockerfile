FROM node:22-alpine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY server/shared/package.json shared/package.json
COPY server/services/appointment-service/package.json services/appointment-service/package.json
RUN npm ci --omit=dev --workspace=shared --workspace=services/appointment-service
COPY server/shared shared
COPY server/services/appointment-service services/appointment-service
ENV PORT=3004
USER node
EXPOSE 3004
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["node", "services/appointment-service/index.js"]
