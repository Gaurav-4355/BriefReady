# Google Sign-In Setup Guide (`GOOGLE_CLIENT_ID`)

BriefReady uses **Google Identity Services (ID Token verification)** as an opt-in authentication layer for the Workspace & Kanban module (`/workspace`). The core Brief Analyzer at `/` remains anonymous and requires zero sign-in.

## 1. Create a Google OAuth 2.0 Client ID

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Navigate to **Google Auth platform** (or **APIs & Services → OAuth consent screen**):
   - Choose **External** user type (unless strictly internal Workspace).
   - Fill in App name (`BriefReady`), support email, and developer contact email.
   - Under **Audience → Test users**, add every Google email address allowed to sign in while the app is in **Testing** mode.
3. Navigate to **Clients** (or **APIs & Services → Credentials → + Create Credentials → OAuth client ID**):
   - **Application type:** `Web application`
   - **Name:** `BriefReady Web Client`
   - **Authorized JavaScript origins:** add **each** origin you open in the browser (trailing slash NOT allowed):
     - `http://localhost:5173`
     - `http://127.0.0.1:5173`
     - `https://<your-vercel-app>.vercel.app`
   - Leave **Authorized redirect URIs** empty (GSI One-Tap / Sign-In button verifies via JS callback `POST /api/auth/google`).
4. Copy the generated Client ID (`*.apps.googleusercontent.com`). Never store any client secret in frontend env vars.

## 2. Where Each Environment Variable Goes

| Variable | Where to set | Value |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Render backend env / root `.env` (single source of truth) | `123456-abc.apps.googleusercontent.com` |
| `VITE_GOOGLE_CLIENT_ID` | Optional local fallback in `frontend/.env` (unnecessary in prod; fetched from `GET /api/auth/config`) | *(optional)* |
| `SESSION_SECRET` | Render backend env / root `.env` | Long random secret string for HMAC session token hashing |
| `DATABASE_URL` | Render backend env / root `.env` | PostgreSQL connection URL (`postgresql://...`) |
| `ADMIN_EMAILS` | Render backend env / root `.env` | Optional comma-separated emails allowed to create workspaces |
| `FRONTEND_URL` | Render backend env / root `.env` | `https://<your-vercel-app>.vercel.app` (local: `http://localhost:5173`) |
| `DEMO_LOGIN` | Root `.env` (keep `false` in prod unless demoing) | `true` or `false` |

## 3. Troubleshooting Exact Error Messages

| Error Shown in UI | Root Cause | Fix |
| --- | --- | --- |
| `Google Sign-In not configured on server` | `GOOGLE_CLIENT_ID` is empty in backend `.env` / Render env | Set `GOOGLE_CLIENT_ID=...` and restart `uvicorn` / redeploy Render |
| `Google sign-in could not load, check your network or ad-blocker` | Browser extension, firewall, or CSP blocked `https://accounts.google.com/gsi/client` | Disable tracker blocker on `localhost` / deploy with updated `frontend/vercel.json` CSP |
| `Google OAuth origin_mismatch` | Current origin (`http://127.0.0.1:5173` vs `http://localhost:5173` vs Vercel preview URL) is not listed in Google Cloud Console | Copy the origin shown in the dev Setup Status panel and add it under **Authorized JavaScript origins** (wait ~5 minutes for propagation) |
| `Access blocked` / Test user error | Consent screen is in **Testing** status and your Google account is not in Test users | Add your email under Google Auth platform → **Audience → Test users** |
| `wrong audience` / `expired` / `email not verified` | Backend `google-auth` rejected token claims | Verify `GOOGLE_CLIENT_ID` matches the client ID used by the browser and retry sign-in |
