# Stage 1: Compile TypeScript sources to JavaScript
FROM node:20-bookworm-slim AS builder

WORKDIR /home/app

COPY package.json tsconfig.json ./
RUN npm install

COPY src ./src
RUN npm run build

# Stage 2: Runtime image (node:20 + git + compiled script.js)
FROM node:20-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /home/app

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

# Copies compiled script.js and its sibling modules into /home/app
COPY --from=builder /home/app/dist/ ./

RUN mkdir -p /home/app/output

ENTRYPOINT ["node", "/home/app/script.js"]
