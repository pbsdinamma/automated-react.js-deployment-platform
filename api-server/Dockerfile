FROM node:20-bookworm-slim AS builder

WORKDIR /app

COPY package.json tsconfig.json ./
COPY prisma ./prisma
RUN npm install

COPY src ./src
RUN npm run build

FROM node:20-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production

COPY package.json ./
COPY prisma ./prisma
RUN npm install --omit=dev && npx prisma generate && npm cache clean --force

COPY --from=builder /app/dist ./dist

EXPOSE 9000

CMD ["node", "dist/index.js"]
