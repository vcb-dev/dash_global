FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
# postinstall chạy `prisma generate` nên cần schema trước khi cài.
COPY prisma ./prisma
RUN npm ci

COPY nest-cli.json tsconfig.json ./
COPY src ./src
COPY lib ./lib
RUN npm run build

FROM node:20-alpine
WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY lib ./lib
COPY migrations ./migrations
COPY scripts ./scripts

ENV PORT=3847
EXPOSE 3847
CMD ["node", "dist/src/main.js"]