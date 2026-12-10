# dash-global BE

API NestJS (Fastify) + Prisma → Supabase Postgres (schema `global` / `vietnam`). SQL dashboard vẫn qua `$queryRaw` trong `lib/queries.js`. Không serve HTML.

```bash
cd be
cp .env.example .env   # điền SUPABASE_DB_URL
npm install
npm run build          # prisma generate + nest build
npm start
# dev: npm run start:dev
# đồng bộ schema Prisma từ Supabase: npm run prisma:pull
```

http://localhost:3847 — health JSON. API: `/api/overview`, `/api/san-pham`, `/api/ton-kho`, `/api/hang-dang-ve`, `/api/hanh-dong`, `/api/filters`.
