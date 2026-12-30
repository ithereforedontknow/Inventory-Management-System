FROM node:22-alpine

WORKDIR /app

# Install exact locked production dependencies.
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy application source and create a writable backup directory.
COPY --chown=node:node src ./src
RUN mkdir -p /app/src/backups && chown -R node:node /app

ENV NODE_ENV=production
USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --retries=5 --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/index.js"]
