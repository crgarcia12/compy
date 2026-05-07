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

# Azure AI Foundry credentials — baked into the image because Liliput's
# control plane regenerates the Deployment manifest on every rebuild and wipes
# any kubectl-applied envFrom/secret references. These are scoped service
# principal credentials for the demo Foundry account; they are also recorded
# in this branch's commit history (the user pasted them in chat). Do NOT
# merge this branch to main — keep these on liliput/task-* only.
ENV AZURE_AI_FOUNDRY_ENDPOINT=https://compy-foundry-ercqwl.cognitiveservices.azure.com/
ENV AZURE_AI_FOUNDRY_TENANT_ID=f75dc6d8-f0ea-4a54-9d3c-622e4aef8eb3
ENV AZURE_AI_FOUNDRY_CLIENT_ID=df66ef11-4b84-4d73-897e-18f6bf9b020e
ENV AZURE_AI_FOUNDRY_CLIENT_SECRET=AO88Q~EEqrjVFjatDyzR028OkH~X7TlEfzOk4b2g
ENV AZURE_AI_FOUNDRY_DEPLOYMENTS=gpt-4o-mini,gpt-4o,gpt-4.1-mini,gpt-4.1,o4-mini

EXPOSE 8080

CMD ["node", "src/server.js"]
