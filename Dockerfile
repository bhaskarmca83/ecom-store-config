# Store-config service image. Build: docker build -t ecom-store-config .
FROM node:22-alpine AS build
WORKDIR /app
# git is needed to install the SDK packages from their git tag (private repo: pass credentials, e.g. a BuildKit secret).
RUN apk add --no-cache git && corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build && pnpm prune --prod

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY seed ./seed
USER node
EXPOSE 3018
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:3018/health/live || exit 1
CMD ["node", "dist/main.js"]
