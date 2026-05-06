# syntax=docker/dockerfile:1.7
FROM mcr.microsoft.com/azurelinux/base/nodejs:20

WORKDIR /app

COPY package.json ./
# No lockfile is required; install only production deps.
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "src/server.js"]
