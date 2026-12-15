FROM node:22-alpine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY server/shared/package.json shared/package.json
COPY server/services/scheduling-service/package.json services/scheduling-service/package.json
RUN npm ci --omit=dev --workspace=shared --workspace=services/scheduling-service
COPY server/shared shared
COPY server/services/scheduling-service services/scheduling-service
ENV PORT=3003
USER node
EXPOSE 3003
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["node", "services/scheduling-service/index.js"]
