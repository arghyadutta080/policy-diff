# PolicyDiff — local setup & deployment

Current scope: Google sign-in, private workspace, and basic PDF upload/removal with PostgreSQL persistence (`SourceDocument`) and private Supabase Storage. No automated test files, background workers, LangSmith tracing, or email service are enabled yet.

Use Node `>=22.0.0 <25` (Render target `24.24.0`) and pnpm (`10.34.10` via Corepack in CI/deploy). Credentials are stored in gitignored `apps/api/.env` and `apps/web/.env.local`.

## Local setup

1. Fill `SUPABASE_SERVICE_ROLE_KEY` in `apps/api/.env`. Create a private bucket named `policydiff-private` in Supabase (allow `application/pdf`, max 2 MB).
2. Confirm `DATABASE_URL` and `DIRECT_URL` in `apps/api/.env`.
3. Register `http://localhost:3000` as an authorized JavaScript origin in Google Cloud Console.
4. Run `pnpm install`, `pnpm db:generate`, `pnpm db:migrate`, then `pnpm dev`.
5. Visit `http://localhost:3000/login`. Sign in with Google, reload, upload/remove a PDF in `/vault`, update your display name in `/settings`, then sign out.

## Deployment

- **Backend (Render)**: Node Web Service from repository root (configured in `render.yaml`).
  - Build: `corepack enable && pnpm install --frozen-lockfile && pnpm db:generate && pnpm --filter @policydiff/api build`
  - Start: `pnpm --filter @policydiff/api start`
  - Health check: `/health/live` (`/health/ready` checks PostgreSQL and Upstash Redis)
  - Set `WEB_ORIGIN` to the exact Vercel origin (no trailing slash) and run `pnpm db:migrate` before launch.
- **Frontend (Vercel)**: Connect repository with Root Directory `apps/web` (Next.js preset, include workspace files outside root directory).
  - Server env: `API_INTERNAL_URL` set to the Render HTTPS origin.
  - Public env: `NEXT_PUBLIC_GOOGLE_CLIENT_ID` matching `GOOGLE_CLIENT_ID` on the API.
