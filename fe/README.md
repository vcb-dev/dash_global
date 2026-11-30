# dash-global FE

React + Vite. URL API lấy từ `.env`:

```
VITE_API_BASE=http://localhost:3847
```

```bash
cd fe
cp .env.example .env
npm install
npm run dev
```

http://localhost:5173

## Vercel

- Root Directory = `fe`
- **`VITE_API_BASE` để trống / xóa** trên Vercel Environment Variables (không trỏ Railway).
- `vercel.json` rewrite `/api/*` và `/auth/*` → Railway → cookie same-origin, Safari không bị `unauthorized`.
