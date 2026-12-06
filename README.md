# Sahulat Backend — REST API & Socket.IO Server

Independent Node.js + Express + Mongoose + Socket.IO backend for **Sahulat — One App for Everyday Services**.

## Setup & Local Development

1. Copy `.env.example` to `.env` and configure required variables (`MONGODB_URI`, `JWT_SECRET`, `ADMIN_INVITE_CODE`) and optional external integrations (`GOOGLE_CLIENT_ID`, `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD`, `CLOUDINARY_*`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Seed demo users and import the portable Sahulat synthetic CSV data pack from `backend/data/`:
   ```bash
   npm run seed
   npm run import-data
   ```
4. Start the standalone local HTTP + Socket.IO server:
   ```bash
   npm run dev
   ```
5. Run unit and integration tests:
   ```bash
   npm test
   ```

## Environment Variables

- `NODE_ENV`, `PORT`
- `MONGODB_URI` (Required in `NODE_ENV=production`)
- `JWT_SECRET`, `JWT_EXPIRES_IN`, `ADMIN_INVITE_CODE`
- `FRONTEND_URL` (comma-separated allowed origins for CORS & password reset links), `ALLOW_VERCEL_PREVIEWS`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (Authenticated provider docs & user avatars; endpoints return `503` rather than simulating uploads in unconfigured environments)
- `GOOGLE_CLIENT_ID` (Server-side Google ID token audience verification; returns `503` when unconfigured)
- `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD`, `SMTP_FROM_NAME` (Gmail SMTP for 15m single-use password reset links; returns `503` when unconfigured)

## Independent Production Deployment (Vercel Serverless)

Deploy `backend/` as an independent Vercel project:

- **Root Directory**: `backend`
- **Serverless Entry Point**: `api/index.js` (reuses cached Mongoose connections via `config/db.js`)
- **Routing Config**: `vercel.json` rewrites `/(.*)` to `/api/index.js`
- **Local Socket.IO vs. Vercel Polling**: Local `index.js` serves JWT-authenticated Socket.IO events; Vercel `api/index.js` persists all updates/notifications to MongoDB for the frontend's 4s visibility-aware Axios polling mode (`VITE_REALTIME_MODE=polling`).
