FROM node:22-alpine

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js ./

# Writable /data owned by the node user for the persistent store
RUN mkdir -p /data && chown -R node:node /data
VOLUME ["/data"]

EXPOSE 8080
USER node
CMD ["node", "server.js"]
