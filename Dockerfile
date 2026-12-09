FROM node:26-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY dist ./dist
COPY public ./public

ENV PORT=3333
ENV QDRANT_URL=http://localhost:6333
ENV COLLECTION_NAME=ai_history

EXPOSE 3333

CMD ["node", "dist/web.js"]
