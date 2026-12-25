# API with LibreOffice so Word files can be printed from the browser (Word -> PDF).
# Render: New Web Service -> Docker -> Root Directory: server
FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer-nogui fonts-dejavu fonts-liberation fonts-noto-core fonts-noto-ui-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 5000
CMD ["node", "src/index.js"]
