FROM node:22-bookworm-slim

WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci && npx playwright install --with-deps chromium

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
ENV HEADLESS=true
ENV MAX_SESSIONS=2
ENV CHROMIUM_NO_SANDBOX=true

EXPOSE 8080

CMD ["node", "dist/server.js"]
