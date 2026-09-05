FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY dist ./dist
COPY public ./public

ENV PORT=3333
ENV QDRANT_URL=http://192.168.2.11:6333
ENV COLLECTION_NAME=ai_history

EXPOSE 3333

CMD ["node", "dist/web.js"]
