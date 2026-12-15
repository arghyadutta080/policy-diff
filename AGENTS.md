# PolicyDiff 2.0

Read docs/product/context.md, docs/milestones/03-plan.md and relevant docs/adr files before changes.
Build a B2C personal policy intelligence platform answering: what changed, why it matters, who is affected, how much, and what next.

## Stable modules
M01 Identity/onboarding; M02 PDF upload/extraction; M03 segmentation/ingestion; M04 vault/single-policy intelligence; M05 matching/version management; M06 semantic/five-question analysis; M07 source evidence/highlighting; M08 reviewed Policy-as-Code; M09 deterministic impact; M10 what-if; M11 safeguards/regression; M12 cross-policy conflicts; M13 source-scoped assistant; M14 reports/exports; M15 jobs/activity/notifications/privacy.

## Scope and boundaries
The owner accepted Milestones 1 and 2 and authorized Milestone 3. Build source-grounded classification, segmentation and human approval. Preserve PDF upload, extraction, source geometry and preview. Embeddings and indexing require Milestone 4 authorization. Matching, comparison, chat, OCR, DOCX, LangSmith and email are deferred.
Use the existing pnpm workspace, Next.js, Express, Prisma, Supabase, BullMQ over Redis TCP, PDF.js, Zod and Pino. Preserve Gemini/LangChain for future features. Preserve Google auth and workspace isolation. API and worker ship together to Render and have independent runtime modes. Web ships to Vercel. Keep server code and secrets outside the browser bundle.

## Invariants
- Verify Google audience, issuer, expiry, subject and verified email. Identify by subject, never auto-link by email.
- Use mandatory strong JWT secret, explicit algorithm/issuer/audience/expiry, revocable DB sessions, HttpOnly same-origin cookies, Origin and JSON checks for mutations. No browser token persistence.
- Resolve users/workspaces from authenticated sessions. Never authorize client-supplied owner/workspace IDs. One workspace per user enforced transactionally and by uniqueness.
- No credentials, raw provider errors, policy text or auth headers in logs/evidence. Env examples only; never commit actual .env files.
- Disclose Gemini processing and require consent before sending extracted text. Treat document text as untrusted data. Validate structured outputs, bound retries and token usage, and resolve source references locally. Do not trace private content.
- Future source PDFs are immutable; page/span/bounding coordinates must come from extraction, never LLM invention.
- Version migrations; never reset/destructively migrate live databases without explicit authorization. Infrastructure fixtures must be isolated and cleaned up.
- Jobs are durable/idempotent; combined mode has one worker initializer. Gracefully close HTTP, workers, queues, Redis and database. No durable local disk on Render.

## Engineering and completion
Use strict TypeScript, feature modules, explicit interfaces at external boundaries, centralized Zod/error handling, accessible truthful UI. Prefer focused implementations over speculative abstractions.
Keep architecture, environment/deployment guidance, acceptance report and docs/codex-evidence current as work occurs. Record actual commands/results/commit references; distinguish Passed, Failed, Blocked, Not executed, Out of scope. Never fabricate model settings, screenshots, tests or private reasoning.
Run pnpm install --frozen-lockfile, pnpm db:generate, pnpm lint, pnpm typecheck and pnpm build. Inspect migration status and obtain owner authorization before remote schema changes. Functional acceptance is manual and owner-led. Do not add automated test frameworks, browser automation, smoke runners, or test workflows. Record actual results and stop at the Milestone 3 handoff. No remote push without permission.
