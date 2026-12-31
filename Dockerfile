FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
COPY src ./src
# What a device needs to run this version. See docs/DEVICE.md.
COPY compose.yaml ./device/
COPY deploy/device ./device
USER 1000
CMD ["node", "src/server.ts"]
