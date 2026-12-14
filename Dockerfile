FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=7000 CACHE_DIR=/data
COPY package.json ./
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 7000
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:7000/health || exit 1
CMD ["node", "src/server.js"]
