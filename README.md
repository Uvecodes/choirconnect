# ChoirVault

**Every voice deserves to be heard.** ChoirVault is a platform for discovering, sharing, and performing choir scripts from voices around the world.

---

## Project Overview

ChoirVault is a full-stack MVP that allows:

- **Users** to register, upload PDF/DOC/DOCX choir scripts, and manage their library
- **Visitors** to browse scripts by voice type, genre, occasion, and language
- **Authenticated users** to bookmark scripts, track downloads, and update profiles

### Tech Stack

| Layer   | Technology                          |
|---------|-------------------------------------|
| Frontend| Vanilla JS, HTML, CSS (no framework) |
| Backend | Node.js, Express                    |
| Database| Supabase (PostgreSQL)               |
| Storage | Supabase Storage                    |
| Auth    | Supabase Auth (JWT)                 |

---

## Setup Instructions

### Prerequisites

- Node.js 18+
- npm or yarn
- Supabase account

### 1. Clone and Install

```bash
cd choirconnect
cd backend && npm install
```

### 2. Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

| Variable                | Description                                      |
|-------------------------|--------------------------------------------------|
| `PORT`                  | API server port (default: 5000)                  |
| `NODE_ENV`              | `development` or `production`                     |
| `FRONTEND_ORIGIN`       | Frontend URL(s) for CORS, comma-separated        |
| `SUPABASE_URL`          | From Supabase → Project Settings → API          |
| `SUPABASE_ANON_KEY`     | Public anon key                                  |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (never expose client-side) |
| `SUPABASE_STORAGE_BUCKET`   | Storage bucket name (e.g. `choir-scripts`)  |
| `RATE_LIMIT_WINDOW_MS`  | Global rate limit window (default: 900000)       |
| `RATE_LIMIT_MAX`       | Max requests per window (default: 100)           |

### 3. Supabase Setup

1. Create a new Supabase project at [supabase.com](https://supabase.com).
2. Run the schema: In SQL Editor, execute `supabase/schema.sql` in full.
3. Create the Storage bucket: Name it `choir-scripts` (or match `SUPABASE_STORAGE_BUCKET`). Set it to **public** for read access.
4. Configure RLS policies per `docs/SECURITY-RLS-CHECKLIST.md`.
5. Optionally enable email confirmation for new users in Auth settings.

### 4. Frontend Configuration

In each HTML page or a shared config, set the API base:

```html
<script>window.CV_CONFIG = { apiBase: 'http://localhost:5000' };</script>
```

For production, replace with your deployed API URL.

---

## How to Run in Development

### Backend

```bash
cd backend
npm run dev   # Uses nodemon for auto-reload
```

API will be available at `http://localhost:5000`.

### Frontend

Serve the `frontend/` directory with any static file server:

```bash
# Using npx (no install)
npx serve frontend -p 3000

# Or Python
python -m http.server 3000 --directory frontend

# Or Node's http-server
npx http-server frontend -p 3000
```

Then open `http://localhost:3000` in your browser. Ensure `FRONTEND_ORIGIN` in `.env` includes `http://localhost:3000`.

---

## API Documentation Summary

All responses follow the shape: `{ success: boolean, message: string, data?: any }`.

### Health & Root

| Method | Path        | Description                    |
|--------|-------------|--------------------------------|
| GET    | `/`         | API info message               |
| GET    | `/api/health` | `{ status: 'ok', timestamp }` |

### Auth (`/api/auth`)

| Method | Path           | Auth | Description                    |
|--------|----------------|------|--------------------------------|
| POST   | `/register`   | No   | Create account                 |
| POST   | `/login`      | No   | Sign in, returns JWT           |
| POST   | `/logout`     | Yes  | Revoke session                 |
| GET    | `/me`         | Yes  | Current user profile           |
| PUT    | `/profile`    | Yes  | Update profile                 |
| PUT    | `/password`   | Yes  | Change password                |
| POST   | `/avatar`     | Yes  | Upload avatar (base64)         |
| DELETE | `/account`    | Yes  | Delete account                 |
| GET    | `/check-username?username=` | No | Username availability |

### Scripts (`/api/scripts`)

| Method | Path        | Auth | Description                        |
|--------|-------------|------|------------------------------------|
| GET    | `/`         | No   | List/search scripts (paginated)    |
| GET    | `/stats`    | No   | Platform stats (scripts, users, downloads) — cached 5 min |
| GET    | `/mine`     | Yes  | Current user's scripts             |
| POST   | `/upload`   | Yes  | Upload script (multipart/form-data) |
| GET    | `/:id`      | No   | Single script by ID                |
| PUT    | `/:id`      | Yes  | Update script (owner only)         |
| DELETE | `/:id`      | Yes  | Delete script (owner only)         |
| POST   | `/:id/download` | Yes | Log download, return file URL  |

**Script query params:** `search`, `voice_type`, `genre`, `occasion`, `language`, `sort`, `page`, `limit`.

### Users (`/api/users`)

| Method | Path                | Auth | Description              |
|--------|---------------------|------|--------------------------|
| GET    | `/:username`        | No   | Public profile + scripts |
| GET    | `/me/bookmarks`     | Yes  | My bookmarks             |
| POST   | `/me/bookmarks/:id` | Yes  | Add bookmark             |
| DELETE | `/me/bookmarks/:id` | Yes  | Remove bookmark          |
| GET    | `/me/downloads`    | Yes  | Download history         |

---

## Security Considerations

- **JWT tokens** stored in `sessionStorage` (default) or `localStorage` (remember me). For production, consider httpOnly cookies.
- **Rate limiting** applied globally and per-route (auth, upload, search).
- **Helmet** sets security headers (CSP, HSTS, etc.).
- **File uploads** validated by MIME type and magic bytes. Max 20 MB.
- **Input validation** via Joi schemas on all mutable endpoints.
- **RLS** enabled on Supabase tables; see `docs/SECURITY-RLS-CHECKLIST.md`.
- **CORS** restricted to `FRONTEND_ORIGIN`.

---

## Future Scale Plan

- **Next.js migration path:** Move frontend to Next.js for SSR, better DX, and API routes. Backend can remain Express or migrate to Next.js API routes.
- **Redis** for stats caching and session storage at scale.
- **CDN** for static assets and script file delivery.
- **Monitoring** (Sentry, DataDog) for errors and performance.
- **Database indexing** on frequently filtered columns (genre, voice_type, created_at).

---

## Project Structure

```
choirconnect/
├── backend/           # Express API
│   ├── controllers/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   └── index.js
├── frontend/          # Static HTML/CSS/JS
│   ├── css/
│   ├── js/
│   ├── pages/
│   ├── index.html
│   └── 404.html
├── supabase/
│   └── schema.sql
├── docs/
│   └── SECURITY-RLS-CHECKLIST.md
├── .env.example
└── README.md
```

---

## License

Proprietary. All rights reserved.
