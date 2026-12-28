FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

ARG VITE_API_BASE_URL=/api
ARG VITE_CLOB_CONTRACT_ID
ARG VITE_USDC_CONTRACT_ID
ARG VITE_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
ARG VITE_GAMMA_API_URL=https://gamma-api.polymarket.com

ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_CLOB_CONTRACT_ID=$VITE_CLOB_CONTRACT_ID \
    VITE_USDC_CONTRACT_ID=$VITE_USDC_CONTRACT_ID \
    VITE_SOROBAN_RPC_URL=$VITE_SOROBAN_RPC_URL \
    VITE_GAMMA_API_URL=$VITE_GAMMA_API_URL

COPY . .
RUN npm run build

FROM caddy:2-alpine

COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv

EXPOSE 80 443
