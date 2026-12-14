FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src ./src
RUN mkdir -p /app/dados && chown -R node:node /app
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
