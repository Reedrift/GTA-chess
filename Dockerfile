FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-numpy ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV CHESS_MODEL_PYTHON=/usr/bin/python3
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

USER 1000:1000
EXPOSE 4317
CMD ["node", "/app/server.mjs"]
