# PolicyDiff 2.0

Read docs/product/context.md, docs/milestones/01-plan.md and relevant docs/adr files before changes.
Build a B2C personal policy intelligence platform answering: what changed, why it matters, who is affected, how much, and what next.

## Stable modules
M01 Identity/onboarding; M02 PDF upload/extraction; M03 segmentation/ingestion; M04 vault/single-policy intelligence; M05 matching/version management; M06 semantic/five-question analysis; M07 source evidence/highlighting; M08 reviewed Policy-as-Code; M09 deterministic impact; M10 what-if; M11 safeguards/regression; M12 cross-policy conflicts; M13 source-scoped assistant; M14 reports/exports; M15 jobs/activity/notifications/privacy.

## Scope and boundaries
Milestone 1 ONLY: infrastructure, Google authentication, one private workspace, empty vault, UI, tests and documentation. No PDF ingestion, segmentation, comparison, impact or chat. Never start Milestone 2 without owner authorization. No enterprise, DOCX, monitoring or HRMS.
Use pnpm; Next App Router/React/Tailwind/shadcn/Lucide/Zustand/TanStack Query; Express REST; Prisma/PostgreSQL/Supabase/pgvector; Redis/BullMQ; Gemini/LangChain/LangSmith; Zod/Nodemailer/Pino; Vitest/Supertest/Playwright.
apps/web is browser-facing; apps/api owns auth/domain/infrastructure and independently runnable workers. packages/contracts contains browser-safe schemas; packages/database is server-only; packages/config holds genuinely shared tooling. Cross-app tests live in tests. Never import database or server secrets into web.

## Invariants
- Verify Google audience, issuer, expiry, subject and verified email. Identify by subject, never auto-link by email.
- Use mandatory strong JWT secret, explicit algorithm/issuer/audience/expiry, revocable DB sessions, HttpOnly same-origin cookies, Origin and JSON checks for mutations. No browser token persistence.
- Resolve users/workspaces from authenticated sessions. Never authorize client-supplied owner/workspace IDs. One workspace per user enforced transactionally and by uniqueness.
- No credentials, raw provider errors, policy text or auth headers in logs/evidence. Env examples only; never commit actual .env files.
- AI is fallible: validate structured output; bound retries/timeouts; no silent fallback for schema/input failures. Trace synthetic data only. Model, dimensions and preprocessing identify an embedding index.
- Future source PDFs are immutable; page/span/bounding coordinates must come from extraction, never LLM invention.
- Version migrations; never reset/destructively migrate live databases without explicit authorization. Infrastructure fixtures must be isolated and cleaned up.
- Jobs are durable/idempotent; combined mode has one worker initializer. Gracefully close HTTP, workers, queues, Redis and database. No durable local disk on Render.

## Engineering and completion
Use strict TypeScript, feature modules, explicit interfaces at external boundaries, centralized Zod/error handling, accessible truthful UI. Prefer focused implementations over speculative abstractions.
Keep architecture, environment/deployment guidance, acceptance report and docs/codex-evidence current as work occurs. Record actual commands/results/commit references; distinguish Passed, Failed, Blocked, Not executed, Out of scope. Never fabricate model settings, screenshots, tests or private reasoning.
Before declaring completion run: pnpm install --frozen-lockfile; pnpm db:generate; pnpm lint; pnpm typecheck; pnpm test; pnpm test:integration; pnpm test:e2e; pnpm build; pnpm infra:smoke; pnpm audit. Record credentials/infrastructure blockers without calling skips passes. Completion requires migrated DB, live infrastructure verification, working auth/workspace isolation and all applicable checks passing. Stop after Milestone 1 report; no remote push without permission.
