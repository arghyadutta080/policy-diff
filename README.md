# PolicyDiff 2.0 — Complete Engineering & Architecture Knowledge Transfer (KT) Guide

> **How to use this guide:** This document gives a complete, beginner-friendly yet deep-engineering walkthrough of **every layer** of PolicyDiff 2.0—from PostgreSQL tables, SQL triggers, authentication cookies, signed Storage URLs, BullMQ/Redis workers, PDF.js coordinate math, and LangChain + Gemini AI schemas all the way to monorepo tooling (`pnpm`), GitHub Actions CI, Render, and Vercel.  
> Every file path and symbol named here comes directly from the live repository so you can read this guide once and then inspect any file line-by-line effortlessly.

---

## Table of Contents

1. [System Big Picture & Runtime Topology](#1-system-big-picture--runtime-topology)
2. [Database Architecture (`15` Active Tables, Migrations & SQL Guarantees)](#2-database-architecture-15-active-tables-migrations--sql-guarantees)
3. [Server Bootstrapping, Security Middleware & Authentication Flow](#3-server-bootstrapping-security-middleware--authentication-flow)
4. [Vault Creation, Direct-to-Storage Upload & File Lifecycle](#4-vault-creation-direct-to-storage-upload--file-lifecycle)
5. [Background Jobs (`Redis` + `BullMQ` + Postgres Reconciler) & PDF Layout Extraction](#5-background-jobs-redis--bullmq--postgres-reconciler--pdf-layout-extraction)
6. [LangChain + Gemini Policy Indexing Pipeline & Bounded Reader](#6-langchain--gemini-policy-indexing-pipeline--bounded-reader)
7. [Complete API Endpoints, Error Codes & Frontend Usage Matrix](#7-complete-api-endpoints-error-codes--frontend-usage-matrix)
8. [Monorepo Architecture (`apps/`, `packages/`, `pnpm`, `tsconfig`, ESLint)](#8-monorepo-architecture-apps-packages-pnpm-tsconfig-eslint)
9. [GitHub Actions CI & Production Deployment (Render + Vercel)](#9-github-actions-ci--production-deployment-render--vercel)
10. [Line-by-Line Code Reading Roadmap](#10-line-by-line-code-reading-roadmap)

---

## 1. System Big Picture & Runtime Topology

PolicyDiff 2.0 is a **B2C personal policy intelligence platform** built around one strict invariant: **an uploaded PDF is immutable**. Instead of rewriting or slicing your PDF files on disk, the system extracts structured page text, visual block coordinates, and policy category page bounds into PostgreSQL, letting you read your original PDF safely inside exact page ranges.

```mermaid
flowchart LR
  Browser["Browser (React 19 + Next.js UI + PDF.js Canvas)"]
  Proxy["Next.js Server Proxy (/api/[...path]) on Vercel"]
  API["Express 5 HTTP API (apps/api) on Render"]
  Worker["BullMQ Consumer + Reconciler (apps/api)"]
  Thread["Sandboxed PDF Parser (node:worker_threads -> dist/pdf-thread.js)"]
  DB[("Supabase PostgreSQL + Prisma 7")]
  Bucket[("Supabase Private Storage Bucket")]
  Redis[("Redis TCP (BullMQ Queue)")]
  Google["Google OAuth + Gemini API via LangChain"]

  Browser -- "JSON API calls (same-origin cookie pd_session)" --> Proxy
  Proxy -- "Allowlisted proxy (API_INTERNAL_URL)" --> API
  Browser -- "Direct signed PUT upload / GET PDF preview" --> Bucket
  API -- "Prisma reads/writes" --> DB
  API -- "Dispatch / Enqueue" --> Redis
  Worker -- "Claim queue jobs" --> Redis
  Worker -- "Download bytes / Check metadata / Delete" --> Bucket
  Worker -- "Zero-copy ArrayBuffer transfer" --> Thread
  Worker -- "Save pages, blocks, checkpoints, categories" --> DB
  API -- "Verify Google ID Token" --> Google
  Worker -- "countTokens + StructuredOutput" --> Google
```

### Four Key Architectural Principles

1. **Zero PDF Bytes Touch Next.js or Express API Servers:**
   - Express configures `express.json({ limit: "32kb" })`, and the Next.js proxy enforces `MAX_BODY_BYTES = 32 * 1024` (`apps/web/src/app/api/[...path]/route.ts`).
   - Actual multi-megabyte PDFs (`<= 25 MiB` / `26,214,400` bytes) flow directly between the user's browser and **Supabase Private Storage** using signed temporary URLs (`PUT` to upload, `GET` to view). The worker downloads PDF bytes strictly inside background processing.
   - Render has no durable local disk; nothing is saved permanently on the server filesystem.
2. **Database Is Always Source of Truth; Redis Is Transient Delivery:**
   - Every job (`ProcessingJob`) lives in PostgreSQL first. Redis (`BullMQ`) delivers fast wakeups, while a 15-second Postgres reconciler (`apps/api/src/modules/files/queue.ts`) guarantees missed, crashed, or restarted jobs recover automatically.
3. **Browser Never Sees Backend Credentials, Tokens, or Raw Provider Errors:**
   - Auth tokens live strictly inside an `HttpOnly` cookie (`pd_session`) proxied on the same origin via Vercel (`/api/*`), never in `localStorage` or JS-accessible state.
   - ESLint (`eslint.config.mjs`) uses `no-restricted-imports` to fail CI if `apps/web` ever imports `@policydiff/database`, `@prisma/*`, `@supabase/*`, or `apps/api/**`.
4. **Compute & Crash Isolation:**
   - PDF.js parsing runs inside a separate `node:worker_threads` thread (`dist/pdf-thread.js`) capped at `128 MB` old-gen heap so a malformed PDF cannot crash the API event loop.

---

## 2. Database Architecture (`15` Active Tables, Migrations & SQL Guarantees)

PolicyDiff uses **Supabase PostgreSQL** through **Prisma 7** (`@prisma/client` + `@prisma/adapter-pg` + `pg` driver in `packages/database/src/index.ts`).

### Why `packages/database/src/index.ts` Configures `PrismaPg` Manually
Supabase exposes PostgreSQL behind **Supavisor** (pgbouncer-compatible transaction/session pooler). `createDatabase(url)` avoids startup parameters like `statement_timeout` (which Supavisor transaction mode rejects) and sets resilient network limits:
- `max: 10` pool connections
- `keepAlive: true` with `keepAliveInitialDelayMillis: 10_000` (prevents cloud NAT/pooler silent TCP drops)
- `connectionTimeoutMillis: 20_000`, `idleTimeoutMillis: 10_000`, `query_timeout: 20_000`
- `transactionOptions: { maxWait: 10_000, timeout: 20_000 }` (important because interactive transactions like `finalize` and `approve` run over remote network hops).

### Schema Evolution Across All 7 Migrations (`packages/database/prisma/migrations/`)

| Migration Folder | Purpose |
| :--- | :--- |
| `202612130001_foundation` | Enables Postgres `vector` extension (reserved for M4+ embeddings), creates `User`, `Workspace`, `AuthSession`, temporary `SmokeJob`, and enables RLS on all tables. |
| `202612130002_source_documents` | Adds `SourceDocument` with `sizeBytes > 0` check constraint and workspace index + RLS. |
| `202612140001_document_processing` | Expands `SourceDocument` (`status`, `pageCount`, `duplicateOfId`, nullable `sha256`, `updatedAt`), adds `UploadSession`, `DocumentExtraction`, `DocumentPage`, `DocumentTextBlock`, `ProcessingJob`, composite workspace FKs, and RLS. |
| `202612140002_drop_smoke_job` | Drops temporary M1 `SmokeJob` table and adds `(documentId, workspaceId, createdAt)` index on `ProcessingJob`. |
| `202612140003_policy_organization` | Extends `ProcessingJob` for M3 runs and adds M3 semantic runs, checkpoints, revisions (with Postgres immutability trigger), collections, sections, and pending amendments. |
| `202612150004_policy_page_ranges` | Additively adds `startPage`, `endPage`, `pageRanges`, `headings`, and `startPage >= 1 AND endPage >= startPage` check constraint for category-level indexing. |
| `202612150005_policy_index_schema_cleanup` | Drops legacy unused line-unit tables (`SemanticUnit`, `SectionMembership`, `SectionDependency`) and renames M3 models/columns/indexes/triggers cleanly to `PolicyIndexRun` (`indexVersion`), `PolicyIndexCheckpoint`, `PolicyIndexRevision`, `PolicyCategory`, and `ProcessingJob.policyIndexRunId` (`kind = 'POLICY_INDEX'`). |

### Database Entity-Relationship Diagram (All `15` Current Tables)

```mermaid
erDiagram
  User ||--|| Workspace : "1:1 (ownerUserId unique)"
  User ||--o{ AuthSession : "sessions"
  Workspace ||--o{ SourceDocument : "tenant boundary"

  SourceDocument ||--o| UploadSession : "upload ticket"
  SourceDocument ||--o{ DocumentExtraction : "1..N extraction generations"

  DocumentExtraction ||--o{ DocumentPage : "pages 1..N"
  DocumentPage ||--o{ DocumentTextBlock : "readingOrder 0..M"
  DocumentExtraction ||--o| ProcessingJob : "EXTRACTION job"
  DocumentExtraction ||--o{ PolicyIndexRun : "indexing runs"

  PolicyIndexRun ||--o| ProcessingJob : "POLICY_INDEX job"
  PolicyIndexRun ||--o{ PolicyIndexCheckpoint : "INTAKE / TOC_INDEX / HEADING_INDEX"
  PolicyIndexRun ||--o| PolicyIndexRevision : "mutable draft -> frozen snapshot"

  PolicyIndexRevision ||--o| PolicyCollection : "when APPROVED"
  PolicyCollection ||--o{ PolicyCategory : "categorized policy bounds"
  PolicyIndexRevision ||--o| PendingAmendment : "when CIRCULAR_OR_AMENDMENT"
```

### Detailed Table-by-Table Reference

#### 1. `User` (`packages/database/prisma/schema.prisma`)
- **Role:** Stores canonical user identity.
- **Columns:** `id` (UUID PK), `googleSubject` (unique Google `sub` claim), `email`, `name`, `avatarUrl` (nullable), `createdAt`, `updatedAt`.
- **Key Rule:** Identified strictly by `googleSubject`, **never** auto-linked by email (protecting against unverified email takeover).

#### 2. `Workspace`
- **Role:** Multi-tenant isolation container ("My policy vault").
- **Columns:** `id` (UUID PK), `ownerUserId` (UUID `@unique`, cascading delete on `User`), `name` (`"My policy vault"`), `createdAt`, `updatedAt`.
- **Key Rule:** `@unique` on `ownerUserId` guarantees at the database level that **every user owns at most one workspace**. Servers resolve `workspaceId` from `session.userId`—clients can never pass a `workspaceId`.

#### 3. `AuthSession`
- **Role:** Server-side revocable login session registry.
- **Columns:** `id`, `userId` (indexed), `tokenId` (UUID `@unique`, matches JWT `jti` claim), `expiresAt` (indexed), `revokedAt` (nullable), `createdAt`.
- **Why it exists:** Stateless JWTs cannot be logged out before `exp`. Storing `tokenId` in Postgres makes `POST /api/auth/logout` immediately invalidate the cookie across all requests.

#### 4. `SourceDocument`
- **Role:** Tracks an uploaded PDF file across its entire lifecycle.
- **Columns:**
  - `id`, `workspaceId`, `objectKey` (`@unique`, format `${workspaceId}/${id}/original.pdf`)
  - `originalName` (sanitized filename), `mimeType` (`"application/pdf"`), `sizeBytes`, `sha256` (nullable until extracted)
  - `status` (default `"UPLOADED"`, or `"UPLOAD_PENDING"`, `"UPLOAD_FAILED"`, `"QUEUED"`, `"VALIDATING"`, `"EXTRACTING"`, `"FINALIZING"`, `"EXTRACTED"`, `"NEEDS_REVIEW"`, `"UNSUPPORTED_SCAN"`, `"DUPLICATE"`, `"CANCELLED"`, `"VALIDATION_FAILED"`, `"EXTRACTION_FAILED"`, `"DELETION_PENDING"`)
  - `pageCount`, `duplicateOfId` (points to existing extracted document ID with matching `sha256` in the same workspace)
- **Indexes:** `[workspaceId, createdAt]`, `@@unique([id, workspaceId])` (used by child composite FKs), `[workspaceId, sha256, status]`, `[status, updatedAt]`.

#### 5. `UploadSession`
- **Role:** Tracks direct-to-storage upload authorization before finalization.
- **Columns:** `documentId` (UUID PK), `workspaceId`, `declaredSizeBytes`, `expiresAt` (indexed for orphan purge), `createdAt`, `finalizedAt`.
- **Relations:** Composite FK `(documentId, workspaceId)` → `SourceDocument(id, workspaceId)` with `ON DELETE CASCADE`.

#### 6. `DocumentExtraction`
- **Role:** Represents one immutable snapshot/generation of PDF text & layout extraction.
- **Why separate from `SourceDocument`?** Allows **Re-extract PDF** (`POST /api/files/:id/reextract`) to run a new extraction (`DRAFT`) while keeping the currently `PUBLISHED` extraction (and any approved `PolicyCollection`/`PolicyIndexRun`) readable until the new generation succeeds and promotes old `PUBLISHED` rows to `ARCHIVED`.
- **Columns:** `id`, `documentId`, `workspaceId`, `parserVersion` (`"pdfjs-6.5.438-layout-1"`), `sourceSha256`, `status` (`"DRAFT"`, `"PUBLISHED"`, `"ARCHIVED"`, `"FAILED"`, `"DUPLICATE"`), `qualityWarnings` (JSON string array), `outline` (JSON `OutlineItem[]`), `pageCount`, `createdAt`, `completedAt`.
- **Indexes:** `@@unique([id, documentId, workspaceId])`, `@@index([documentId, status])`.

#### 7. `DocumentPage`
- **Role:** Page-level metadata, full raw page text, and extraction warnings for a `DocumentExtraction`.
- **Columns:** `id`, `extractionId` (`ON DELETE CASCADE`), `pageNumber` (`@@unique([extractionId, pageNumber])`), `width`, `height`, `rotation`, `crop` (PDF `page.view` box), `extractedText`, `warnings` (JSON array).

#### 8. `DocumentTextBlock`
- **Role:** Visual line/block records inside a `DocumentPage` preserving reading order, semantic block type (`heading`, `paragraph`, `list`, `table_candidate`, `header`, `footer`, `header_candidate`, `footer_candidate`), and **exact text-run coordinates**.
- **Columns:** `id`, `pageId` (`ON DELETE CASCADE`), `readingOrder` (`@@unique([pageId, readingOrder])`), `blockType`, `originalText`, `headingLevel` (`1..6` or `null`), `items` (JSON `SourceItem[]` with UTF-16 `start`/`end`, `font`, `height`, `transform`, and 4-corner normalized `quad` coordinates).

#### 9. `ProcessingJob`
- **Role:** Unified background queue & progress record for **both** PDF extraction (`kind = "EXTRACTION"`) and AI policy indexing (`kind = "POLICY_INDEX"`).
- **Columns:**
  - `id`, `kind`, `extractionId` (`@unique`, nullable), `policyIndexRunId` (`@unique`, nullable), `documentId`, `workspaceId`
  - `status` (`"QUEUED"`, `"RUNNING"`, `"COMPLETED"`, `"FAILED"`, `"CANCELLED"`)
  - `stage` (Extraction: `QUEUE`, `VALIDATING`, `EXTRACTING`, `FINALIZING`, `RETRY_WAIT`, `EXTRACTED`, etc.; Policy Index: `QUEUE`, `PREPARING_INPUT`, `CLASSIFYING_DOCUMENT`, `DETECTING_INDEX`, `CATEGORIZING_POLICIES`, `BUILDING_PREVIEW`, `AWAITING_REVIEW`, `APPROVED`, `INDEX_RETRY_WAIT`, `INDEX_FAILED`, `CANCELLED`)
  - `completedUnits`, `totalUnits`, `attemptCount`, `maxAttempts`, `claim` (UUID lock token), `errorCode`, `errorMessage`, `createdAt`, `updatedAt`, `startedAt`, `completedAt`, `cancellationRequestedAt`.
- **SQL Check Constraint (`ProcessingJob_kind_target_check`):** Guarantees strictly one target is non-null:
  `("kind" = 'EXTRACTION' AND "extractionId" IS NOT NULL AND "policyIndexRunId" IS NULL) OR ("kind" = 'POLICY_INDEX' AND "extractionId" IS NULL AND "policyIndexRunId" IS NOT NULL)`.

#### 10. `PolicyIndexRun`
- **Role:** Consent ledger, model configuration record, and execution state machine for one Gemini indexing run pinned to a specific `DocumentExtraction`.
- **Columns:** `id`, `extractionId`, `documentId`, `workspaceId`, `status` (`QUEUED`, `RUNNING`, `AWAITING_REVIEW`, `APPROVED`, `PENDING_AMENDMENT_MATCH`, `EXCLUDED`, `SUPERSEDED`, `FAILED`, `CANCELLED`), `consentedAt`, `consentVersion` (`"gemini-extracted-text-v1"`), `correction` (nullable user type override), `classifierModel`, `segmenterModel`, `promptVersion` (`"policy-index-v2"`), `indexVersion` (`"page-ranges-v2"`), `settings` (JSON token/repair/section limits), `prepared` (`Boolean`), `quality` (JSON flags), `classification` (JSON early intake summary), `decision`, `createdAt`, `updatedAt`.
- **Partial Unique Index (`PolicyIndexRun_one_current_per_document`):** Enforces at most **1** non-superseded run per `(documentId, workspaceId)` across `'QUEUED', 'RUNNING', 'AWAITING_REVIEW', 'APPROVED', 'PENDING_AMENDMENT_MATCH', 'EXCLUDED'`.

#### 11. `PolicyIndexCheckpoint`
- **Role:** Atomic per-`(phase, window)` Gemini call cache and budget guard (`INTAKE`, `TOC_INDEX`, `HEADING_INDEX`).
- **Columns:** Composite PK `(runId, workspaceId, phase, window)`, `result` (JSON), `calls` (incremented **before** calling Gemini to prevent runaway loops), `repairs`, `usage` (`{ input, output, total }` token telemetry), `model`, `createdAt`.
- **Why separate from `PolicyIndexRun`?** Uses atomic `upsert` + `{ increment: 1 }` per phase, surviving BullMQ worker crashes/retries without re-paying Gemini or colliding with `PolicyIndexRun` progress updates.

#### 12. `PolicyIndexRevision`
- **Role:** Holds the editable draft (`PolicyIndexDraft` JSON) + optimistic lock counter `version` during human review, then freezes permanently on approval.
- **Columns:** `id`, `runId` (`@unique`), `workspaceId`, `version` (default `1`), `content` (JSON `PolicyIndexDraft`), `approvedAt` (nullable), `updatedAt`.
- **SQL Trigger (`PolicyIndexRevision_immutable_after_approval`):** `BEFORE UPDATE` trigger (`reject_approved_policy_index_revision_update()`) throws `'Approved policy index revisions are immutable'` if `OLD."approvedAt" IS NOT NULL`.  
  *Architectural reason this is NOT merged onto `PolicyIndexRun`:* When you click **Re-index** on an already-approved document, `service.ts` must update `PolicyIndexRun.status` to `"SUPERSEDED"`. Keeping `PolicyIndexRevision` separate keeps the approved draft immutable in Postgres while letting the run lifecycle transition cleanly.

#### 13. `PolicyCollection`
- **Role:** Approved Vault container representing one organized document/bundle (`"Techolution India Employee Handbook - Policy Categories"`).
- **Columns:** `id`, `revisionId` (`@unique`), `runId`, `workspaceId`, `title`, `description`, `createdAt`. Owns `categories` (`PolicyCategory[]`).
- **Why separate from `PolicyIndexRevision`?** Separates active Vault records from failed/cancelled/superseded drafts and sets up Milestone 4/5 bundle comparison cleanly.

#### 14. `PolicyCategory`
- **Role:** Core product unit displayed in `/vault` and `/review` (e.g., *Leave Policy*, *Travel Policy*), ready to anchor Milestone 4 clause chunks & vector embeddings.
- **Columns:** `id`, `collectionId`, `runId`, `workspaceId`, `position`, `title`, `canonicalTopic`, `description`, `startPage`, `endPage` (`PolicyCategory_page_bounds_check`: `"startPage" >= 1 AND "endPage" >= "startPage"`), `pageRanges` (JSON `PageRange[]`, e.g., `[{ startPage: 5, endPage: 8 }, { startPage: 67, endPage: 68 }]`), `headings` (JSON `CategoryHeading[]`).
- **Unique constraints:** `(id, runId, workspaceId)` and `(collectionId, position)`.

#### 15. `PendingAmendment`
- **Role:** Holds approved `CIRCULAR_OR_AMENDMENT` findings awaiting Milestone 5 policy matching.
- **Columns:** `id`, `revisionId` (`@unique`), `runId`, `workspaceId`, `details` (JSON `Classification` with verified `facts` & `affectedTopics`), `createdAt`.

### Database Security Rules
- **Row-Level Security (`ENABLE ROW LEVEL SECURITY`):** Enabled across tables with no public/anon policies so Supabase's browser Data API cannot access tables directly; only the Express backend database role queries them.
- **Redacted Logging (`apps/api/src/infrastructure/logger.ts`):** `pino` redacts `req.headers.authorization`, `req.headers.cookie`, `res.headers.set-cookie`, `credential`, `token`, `password`, and `secret` globally. No policy text or raw provider errors are logged.

---

## 3. Server Bootstrapping, Security Middleware & Authentication Flow

### How `apps/api` Starts (`bootstrap.ts`, `server.ts`, `worker.ts`)
- `apps/api/src/config/env.ts` loads `.env` (`apps/api/.env` in dev or parent `.env` relative to `dist/`) and validates every env variable using `envSchema` (`NODE_ENV`, `PORT`, `WEB_ORIGIN`, `DATABASE_URL`, `JWT_SECRET >= 32 chars`, `GOOGLE_CLIENT_ID`, `APP_MODE`, `REDIS_URL` requiring `rediss://` unless localhost, `QUEUE_PREFIX`, `WORKER_CONCURRENCY` 1..2, `JOB_MAX_ATTEMPTS`, PDF limits, Supabase keys, Gemini keys, AI limits).
- `bootstrap(mode?)` (`apps/api/src/bootstrap.ts`):
  1. Connects `createDatabase(env.DATABASE_URL)` and `documentQueue(env, db)`.
  2. If `APP_MODE !== "worker"`, starts Express (`createApp`) listening on `env.PORT`.
  3. If `APP_MODE === "worker"` (`node dist/worker.js`), runs background queue consumer + reconciler without an HTTP port.
  4. In `"combined"` mode (`node dist/server.js`, used on Render free tier), runs both HTTP + BullMQ worker inside one process.
  5. Registers `SIGTERM`/`SIGINT` handlers for graceful shutdown (closes HTTP server & idle sockets → waits for BullMQ `worker.close()` + `queue.close()` → closes Redis → disconnects Prisma).

### Defense-in-Depth Request Security Stack
1. **Vercel Security Headers (`apps/web/next.config.ts`):** Sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, and `poweredByHeader: false`.
2. **Next.js BFF Route Proxy (`apps/web/src/app/api/[...path]/route.ts`):**
   - Matches every incoming `/api/*` request against strict allowlist regexes (`STATIC_ROUTES`, `fileItem`, `fileRead`, `fileAction`, `jobItem`, `policyIndexRead`, `policyIndexAction`, `policyIndexDraft`). Anything else immediately gets `404 NOT_FOUND`.
   - Enforces streamed body cap (`boundedBody`: `MAX_BODY_BYTES = 32 * 1024`), forwards only safe headers (`cookie`, `origin`, `content-type`, `x-policydiff-request`, `x-policydiff-expected-user`), sets `45s` `AbortSignal.timeout`, disables caching (`Cache-Control: no-store`), forbids redirects (`redirect: "error"`), and forwards `Set-Cookie` cleanly so the cookie stays **same-origin** on the web domain.
3. **Express Global Pipeline (`apps/api/src/app.ts`):**
   - Assigns `X-Request-ID` per request and logs `{ requestId, method, path, status, durationMs }`.
   - Applies `helmet()`, `cors({ origin: env.WEB_ORIGIN, credentials: true, methods: ["GET", "POST", "PATCH", "DELETE"], allowedHeaders: ["Content-Type", "X-PolicyDiff-Request", "X-PolicyDiff-Expected-User"] })`, `express.json({ limit: "32kb" })`, `cookieParser()`, and `csrfGuard(env)`.
4. **`csrfGuard` (`apps/api/src/middleware/csrf.ts`):** Every `POST`, `PATCH`, or `DELETE` fails with `403 CSRF_REJECTED` unless `Origin === env.WEB_ORIGIN`, header `X-PolicyDiff-Request === "1"`, and `Content-Type` is `application/json`.
5. **Centralized Error Handler (`apps/api/src/middleware/error-handler.ts`):** Translates `ZodError` → `400 VALIDATION_ERROR` (returning only issue `path` + `code`), `HttpError` → custom status/code, oversized JSON → `413 PAYLOAD_TOO_LARGE`, malformed JSON → `400 INVALID_REQUEST`, and unknown errors → `500 INTERNAL_ERROR` (logging only safe `errorName`/`errorCode`).

### Google Sign-In, Workspace Creation & Multi-Tab Session Protection

```mermaid
sequenceDiagram
  participant User as Browser (/login -> ProtectedShell)
  participant Google as Google OAuth SDK
  participant WebAPI as fetch /api/* (apps/web/src/lib/api.ts)
  participant Proxy as Next Proxy (/api/[...path]/route.ts)
  participant Express as Express Auth Routes + requireAuth
  participant Postgres as Supabase Postgres

  User->>Google: Click Google Sign-In
  Google-->>User: Returns signed JWT credential
  User->>WebAPI: api("/auth/google", POST)
  WebAPI->>Proxy: POST /api/auth/google + CSRF headers
  Proxy->>Express: Forward JSON + Origin + X-PolicyDiff-Request: 1
  Express->>Express: OAuth2Client.verifyIdToken() + validateGooglePayload()
  Express->>Postgres: Serializable TX: upsert User (by googleSubject) -> upsert Workspace -> insert AuthSession
  Express-->>Proxy: 200 { user } + Set-Cookie: pd_session=<HS256 JWT> (HttpOnly)
  Proxy-->>User: Cookie saved same-origin; Zustand useAuth.setUser(user)
  User->>User: Redirect /dashboard -> ProtectedShell mounts PrivateWorkspace QueryClient
  loop Every 60s / Window Focus / Page Nav
    User->>Express: GET /api/auth/me (cookie + X-PolicyDiff-Expected-User omitted on /auth/me)
    Express->>Postgres: Verify HS256 JWT + AuthSession (!revokedAt && expiresAt > now)
  end
```

- **Code files to read:** `apps/api/src/modules/auth/{google.ts,repository.ts,service.ts,routes.ts}`, `apps/api/src/middleware/auth.ts`, `apps/api/src/modules/workspaces/routes.ts`, `apps/web/src/features/auth/{login.tsx,store.ts,protected-shell.tsx}`, `apps/web/src/lib/api.ts`, `apps/web/src/app/(workspace)/settings/page.tsx`.
- **Important security subtleties:**
  - `validateGooglePayload` (`google.ts`) checks `aud`, `iss` (`accounts.google.com` or `https://accounts.google.com`), `exp > now`, non-empty `sub`, `email_verified === true`, and `email`.
  - `authRepository.login` runs in `Serializable` isolation (retrying `P2002`/`P2034` up to 3 times): it **never** links two different Google subjects that share an email, creates `"My policy vault"` workspace automatically on first login, and inserts an `AuthSession` row.
  - `requireAuth` (`middleware/auth.ts`) checks both JWT signature (`algorithms: ["HS256"]`, `issuer: "policydiff-api"`, `audience: "policydiff-web"`) **and** database `AuthSession` state. It also compares `X-PolicyDiff-Expected-User` (sent by `apps/web/src/lib/api.ts`) against `session.userId`—if you signed into a different Google account in another browser tab, old tabs immediately receive `401 SESSION_CHANGED` instead of mutating the wrong account!
  - `ProtectedShell` wraps `<PrivateWorkspace>` inside a `QueryClient` keyed to session lifecycle (`client.clear()` on unmount) and `useAuth` Zustand `epoch` increments whenever the user ID changes, preventing stale cross-user React Query cache leaks.

---

## 4. Vault Creation, Direct-to-Storage Upload & File Lifecycle

- **Files:** `apps/api/src/infrastructure/storage.ts`, `apps/api/src/modules/files/{routes.ts,repository.ts,service.ts}`, `apps/web/src/app/(workspace)/vault/page.tsx`, `apps/web/src/features/documents/status.tsx`.

### Private Storage Safety (`apps/api/src/infrastructure/storage.ts`)
- `storageAdapter(env)` creates a service-role Supabase Storage client (`persistSession: false`) bound to `env.SUPABASE_STORAGE_BUCKET` (`policydiff-private`).
- `scopedKey(workspaceId, objectKey)` validates `workspaceId` as UUID, confirms `objectKey` starts with `${workspaceId}/`, and rejects empty segments, `.`, `..`, or `\`.
- `assertPrivate()` queries Supabase bucket metadata before every upload, read, or cleanup and throws `503 BUCKET_MUST_BE_PRIVATE` if `data.public === true`.

### 3-Step Direct Upload Flow (`vault/page.tsx` → `files/service.ts`)
1. **Browser Validation & Authorization (`POST /api/files/uploads`):**
   - `uploadRequestSchema` enforces `.pdf` filename (`5..160` chars), `0 < sizeBytes <= 26,214,400`, `mimeType === "application/pdf"`.
   - `filesService.initiate` verifies private bucket (`assertPrivate`), sanitizes filename (`sanitizePdfFilename`), picks UUID `id` and `objectKey = "${workspaceId}/${id}/original.pdf"`, inserts `SourceDocument` (`status: "UPLOAD_PENDING"`) + `UploadSession` (`declaredSizeBytes`, `expiresAt = now + 125 minutes`), and generates a **120-minute signed upload URL** (`createSignedUploadUrl(..., { upsert: false })`). If signing fails, it immediately cleans up the DB row.
   - Returns `201 { id, url, expiresAt }`.
2. **Direct Browser PUT to Supabase Storage (`vault/page.tsx`):**
   - Browser uploads the raw `File` via `fetch(signed.url, { method: "PUT", credentials: "omit", redirect: "error", headers: { "Content-Type": "application/pdf", "x-upsert": "false" }, signal: AbortSignal.timeout(300_000) })`.
   - `x-upsert: false` prevents replacing an already-uploaded file on the same key.
3. **Finalization & Enqueue (`POST /api/files/:id/finalize`):**
   - `filesService.finalize` checks `UploadSession` hasn't expired, calls `storage.metadata(workspaceId, objectKey)` (`bucket.info`), and strictly compares `actualSize === declaredSizeBytes` + `actualType === "application/pdf"` (`422 UPLOAD_MISMATCH` if mismatched, marking `UPLOAD_FAILED`).
   - Calls `enqueueExtraction` in a transaction: sets `SourceDocument.status = "QUEUED"`, stamps `UploadSession.finalizedAt`, inserts a `DocumentExtraction` (`status: "DRAFT"`), inserts a `ProcessingJob` (`kind: "EXTRACTION"`, `maxAttempts: env.JOB_MAX_ATTEMPTS`), calls `queue.dispatch()`, and returns `202 { job }`.

### Full `SourceDocument` Lifecycle States
- **Pending/Active:** `UPLOAD_PENDING` → `QUEUED` → `VALIDATING` → `EXTRACTING` → `FINALIZING` (polled every `4s` on `/vault` and `/documents/[id]`, and `2.5s` on `/activity`).
- **Completed Outcomes:** `EXTRACTED` (clean), `NEEDS_REVIEW` (has warnings like table columns, missing geometry, or truncation limits), `UNSUPPORTED_SCAN` (`>= 80%` pages have `< 20` chars; OCR is out of scope), `DUPLICATE` (same workspace already extracted identical `sha256`).
- **Terminal/Discard/Cleanup:** `UPLOAD_FAILED`, `VALIDATION_FAILED`, `EXTRACTION_FAILED`, `CANCELLED`, `DELETION_PENDING`.

### Snapshot-Isolated Re-Extraction & Deletion
- **`POST /api/files/:id/reextract`:** Allowed on `EXTRACTED`, `NEEDS_REVIEW`, `UNSUPPORTED_SCAN`. Checks `ProcessingJob` to ensure no `POLICY_INDEX` job is active (`409` if running), then creates a fresh `DRAFT` `DocumentExtraction` + `EXTRACTION` `ProcessingJob` **without changing `SourceDocument.status` or overwriting existing `PUBLISHED` pages/approved categories** (`preservePublished = true`).
- **`DELETE /api/files/:id`:** Marks `SourceDocument.status = "DELETION_PENDING"`, releases any `DUPLICATE` pointers referencing it back to `UPLOADED`, cancels in-flight jobs + draft pages, and lets the background `cleanup()` job delete the Supabase Storage object first before deleting the DB row. *(If `UPLOAD_PENDING`, `cleanup()` waits until `upload.expiresAt` passes so an unused signed upload token cannot sneak bytes in after DB deletion.)*

---

## 5. Background Jobs (`Redis` + `BullMQ` + Postgres Reconciler) & PDF Layout Extraction

- **Files:** `apps/api/src/modules/files/queue.ts`, `processing.ts`, `apps/api/src/infrastructure/pdf/{parser.ts,thread.ts,protocol.ts}`, `apps/web/src/features/documents/pdf-viewer.tsx`.

### How Postgres + Redis + BullMQ Work Together (`files/queue.ts`)
1. **Two Separate Redis Clients:**
   - `producer`: `enableOfflineQueue: false`, `commandTimeout: 5000`, `maxRetriesPerRequest: 1` (fail-fast so API calls never hang if Redis blips).
   - `consumer` (created unless `APP_MODE === "api"`): `maxRetriesPerRequest: null` (required by BullMQ blocking commands).
2. **Single Multiplexed BullMQ Queue (`"document-extraction"`):**
   - Prefixed by `env.QUEUE_PREFIX` (`policydiff-dev` or `policydiff-prod`).
   - Worker checks `"runId" in job.data ? processPolicyIndex(...) : processDocument(...)`.
   - Configured with `concurrency: env.WORKER_CONCURRENCY` (default `1` so extraction and indexing don't contend on single-instance Render), `lockDuration: 60_000`, `maxStalledCount: 2`.
3. **Why the 15-Second `dispatch()` / Reconciler Exists (`queue.ts` lines 79–326):**
   - API mutations never fail just because Redis momentarily hiccups; `dispatch()` runs `Promise.allSettled([reconcile(), cleanup()])` on startup, every `15_000ms`, and immediately after every queue mutation:
     - **`reconcile()` cancellation:** Looks up recent `CANCELLED` `ProcessingJob` rows (`completedAt > now - 120s`) and removes waiting/delayed/prioritized items from BullMQ.
     - **`reconcile()` recovery:** Queries `ProcessingJob` where `status === "QUEUED"` OR `status === "RUNNING"` with `updatedAt < now - 180_000`.
       - If BullMQ already marked the job `failed`/`completed`, or missing with `attemptCount >= maxAttempts`, marks `ProcessingJob` as `FAILED` (`INDEX_INTERRUPTED` / `PROCESSING_INTERRUPTED`), rolls back `PolicyIndexRun` (`FAILED`) or cleans incomplete `DocumentPage` rows and updates extraction/document status cleanly.
       - Otherwise re-adds the missing job (`"index"` or `"extract"`) to BullMQ with remaining attempts (`maxAttempts - attemptCount`) and exponential backoff (`env.JOB_BACKOFF_MS`, default `5000ms`).
     - **`cleanup()` garbage collection:** Finds expired `UPLOAD_PENDING` / `UPLOAD_FAILED` uploads (`expiresAt <= now && finalizedAt IS NULL`) or `DELETION_PENDING` docs, deletes the PDF blob from Supabase Storage (`storage.remove`), and deletes the `SourceDocument` (cascading all child tables).

### Inside `processDocument` (`files/processing.ts`) & `pdf/thread.ts` (Splitting PDFs into Titles, Paragraphs & Coordinates)

```mermaid
flowchart TD
  Claim["Claim EXTRACTION job with randomUUID() lease & increment attemptCount"] --> Download["Download bytes via short-lived signedRead URL (timeout 30s)"]
  Download --> Verify["Verify exact size, %PDF- / %%EOF markers, compute SHA-256"]
  Verify --> Spawn["Spawn worker_threads (dist/pdf-thread.js, 128MB heap, 120s timeout)"]
  Spawn --> Open["PDF.js getDocument (COPY permission check, <=200 pages, getOutline bookmarks)"]
  Open --> Loop["For each page 1..N:"]
  Loop --> Runs["streamTextContent -> Transform glyphs to normalized [0..1] 4-corner quads + check commonObjs bold"]
  Runs --> Lines["Sort by y,x -> Group runs into lines (dy < max(2, median*0.35)) -> Detect table gaps > 0.12"]
  Lines --> Classify["Classify header_candidate (y<0.13), footer_candidate (y>0.88), table_candidate, heading, list, paragraph"]
  Classify --> SavePage["Write DocumentPage + DocumentTextBlock[] + update ProcessingJob.completedUnits"]
  SavePage --> Loop
  Loop --> Publish["Transaction w/ pg_advisory_xact_lock: check SHA-256 duplicates, promote >=50% margins, publish extraction"]
```

Let's examine the exact algorithms in **`apps/api/src/infrastructure/pdf/thread.ts`** and **`processing.ts`**:

1. **Worker Thread Isolation & Safety Caps (`parser.ts` + `thread.ts`):**
   - `openParser` transfers `bytes.buffer` to `new Worker("./pdf-thread.js")` (`maxOldGenerationSizeMb: 128`, `maxYoungGenerationSizeMb: 24`, timeout `env.PDF_EXTRACTION_TIMEOUT_MS = 120_000ms`).
   - Enforces `PDF_MAX_PAGES` (`200`), `PDF_MAX_TEXT_ITEMS` (`100_000`), `PDF_MAX_TEXT_CHARS` (`2_000_000`), `80_000` chars/page, `4_000` runs/page, and `4_000` chars/run. Exceeding a cap triggers `truncated = true` + warning `"Extraction reached a configured safety limit."` without crashing.
2. **Coordinate & Font Geometry Math (`thread.ts` lines 144–205):**
   - Transforms PDF text-space coordinates into normalized viewport coordinates using `Util.transform(viewport.transform, source.transform) = [a, b, c, d, x, y]`.
   - Computes font scale/height, reads font family + `page.commonObjs.get(source.fontName).name`, and sets `bold = /bold|black|heavy|semibold|demi/i.test(fontLabel)`.
   - Uses `ascent`, `descent`, and `length = Math.abs(source.width)` to compute a 4-corner normalized polygon `quad: Point[]` (`[topLeft, topRight, bottomRight, bottomLeft]` clamped `[0..1]`). Rejects degenerate zero-area quads (`area <= 1e-10`) and flags missing-geometry warnings cleanly.
3. **Line Grouping & Heading vs Prose Heuristics (`thread.ts` lines 214–318):**
   - Computes `median` font size for the page and groups runs sorted top-to-bottom / left-to-right into lines (`max 32 runs/line`, vertical delta `< max(2, median * 0.35)`).
   - Flags **`tableLines`** if horizontal gap between two adjacent runs exceeds `0.12` (12% of page width).
   - Detects margin edge zones: `y < 0.13` → **`header_candidate`**, `y > 0.88` → **`footer_candidate`**.
   - Builds `originalText` and tracks UTF-16 `start`/`end` character indexes for every `SourceItem` inside `block.items`.
   - Promotes a non-table, non-margin line (`2..130` chars) to **`heading`** (`blockType: "heading"`, `headingLevel: 1..6`) if ANY matches:
     - Matches an embedded PDF bookmark (`pdf.getOutline()`),
     - `largeHeading`: contains run `> median * 1.18` and is **not** a numbered prose sentence,
     - `boldHeading`: all runs bold + vertical whitespace gap (`dy > median * 1.35`) + doesn't end in `.?!` + `<= 95` chars,
     - `whitespace && allCapsHeading` (all letters uppercase, `4..115` chars, no trailing `.?!`, e.g., `TAKE A BREAK: YOUR LEAVE, YOUR TIME`),
     - `subtitleLine` (parenthetical label like `(Leave Policy)`),
     - `shortTopicHeading` (numbered prefix like `1. Annual Leaves` that fails `proseNumberedSentence`—keeping long items like `1. Travel: Techolution will cover...` cleanly as **`paragraph`**!),
     - `whitespace && titleCaseHeading` (`4..72` chars, `<= 9` words, not starting with `note`/`tip`/`disclaimer`/`example`/`page`).
4. **Atomic Claim Checks, Repeating Margins, Advisory Lock Deduplication & Publication (`processing.ts`):**
   - Before every page write (`write()`), verifies BOTH `SourceDocument.status` eligibility AND `ProcessingJob` still owns `claim` (`status === "RUNNING"`). Losing claim throws `ClaimLost` cleanly (e.g., if user cancelled).
   - In `FINALIZING`, promotes `header_candidate`/`footer_candidate` lines whose digit-normalized signature (`\d+ -> #`) appears on `>= max(2, ceil(pageCount / 2))` pages to permanent `"header"` or `"footer"`.
   - Runs `SELECT pg_advisory_xact_lock(hashtextextended(workspaceId || hash, 0))` to serialize same-workspace `sha256` duplicate checking cleanly under concurrent uploads.
   - Marks extraction `"PUBLISHED"` (moving prior `"PUBLISHED"` extraction to `"ARCHIVED"` during `reextract`), records `outline` (`<= 500` headings), and sets final `SourceDocument.status` (`DUPLICATE`, `UNSUPPORTED_SCAN` if `>= 80%` sparse pages, `NEEDS_REVIEW` if warnings present, or `EXTRACTED`).
5. **Frontend Highlight Rendering (`apps/web/src/features/documents/pdf-viewer.tsx`):**
   - `/documents/[id]` fetches outline + 15-block pages (`GET /files/:id/extraction`, `/files/:id/pages/:page?offset=0`) and signed read URL (`/files/:id/read-url`).
   - `<PdfViewer>` loads the PDF via `pdfjs-dist` Web Worker, renders pages onto a **detached offscreen `<canvas>`** (capped at `dpr <= 2` and `<= 8,000,000` pixels), and copies bitmap + dimensions atomically onto the visible `<canvas>` so switching pages or toggling preview never flickers. Clicking any extracted block paints `bg-amber-400/40` overlays using `clipPath: polygon(...)` from `item.quad`.

---

## 6. LangChain + Gemini Policy Indexing Pipeline & Bounded Reader

Once extracted, `/documents/[id]/review` lets the owner authorize Gemini processing (`consent: "gemini-extracted-text-v1"`), creating a `PolicyIndexRun` + `ProcessingJob` (`kind: "POLICY_INDEX"`).

```mermaid
flowchart TD
  Start["Claim POLICY_INDEX job -> verify promptVersion & indexVersion"] --> Digest["loadDocumentDigest (1 SQL query, strips headers/footers & >=45% repeating lines)"]
  Digest --> Intake["LangChain Phase 1: INTAKE (leading pages 1..10 + outline -> classify + extract TOC)"]
  Intake --> Route{"RunnableBranch Routing"}

  Route -- "POLICY_BUNDLE + TOC found" --> Offset["resolveTocEntries: score offsets -5..+25 vs DB normalized page text"]
  Offset --> TocCat["LangChain Phase 2A: TOC_INDEX (group TOC items -> categories)"]
  TocCat --> TocFinalize["finalizeTocCategories: merge pageRanges, sweep missed entries, attach headingsInRanges"]

  Route -- "POLICY_BUNDLE + NO TOC" --> HeadingPool["Filter <=280 DB headings only (no paragraphs)"]
  HeadingPool --> HeadingCat["LangChain Phase 2B: HEADING_INDEX (group headingIndices -> categories)"]
  HeadingCat --> HeadingFinalize["finalizeHeadingCategories: compute lowerBound/upperBound from DB heading pages"]

  Route -- "STANDALONE_POLICY" --> SingleCat["Single category 1..pageCount + DB headings (zero LLM cost)"]
  Route -- "CIRCULAR_OR_AMENDMENT / NON_POLICY" --> VerifyFacts["Verify verbatim amendment quotes against extracted DB pages"]

  TocFinalize --> Save["Save PolicyIndexRevision (version 1) + status = AWAITING_REVIEW"]
  HeadingFinalize --> Save
  SingleCat --> Save
  VerifyFacts --> Save
```

### Detailed Stage-by-Stage Code Walkthrough (`apps/api/src/modules/policy-index/`)

#### 1. Structural Digest Loader (`digest.ts`)
- `loadDocumentDigest(db, extractionId, assertActive)` runs **one eager Prisma query** loading `DocumentExtraction`, all `DocumentPage` rows, and all `DocumentTextBlock` rows in ascending reading order.
- Computes `lineSpread` across pages and strips `blockType === "header" || "footer"` **plus** any line signature appearing on `>= max(3, ceil(pageCount * 0.45))` pages—so repeating footers/disclaimers never clutter prompts or headings.
- Builds `leadingPages` (`pageNumber <= 10`): grants `2400` chars/page to pages `1..5` or pages showing TOC cues (`table of contents`/`contents`/`index` or `>= 3` lines ending in page numbers), and `1000` chars/page to prose pages `6..10`.
- Builds `headings` (`<= 800` candidate titles across the whole PDF) and normalized `pages` (`normalizedText` for fast TOC matching & verbatim quote verification).

#### 2. LangChain Runnables, Gemini Hardening & Checkpoint Runner (`infrastructure/ai.ts`, `policy-index/model.ts`, `policy-index/chain.ts`)
- **`apps/api/src/infrastructure/ai.ts` (`modelFactory` + `transientRetry`):**
  - Instantiates `ChatGoogle` (`@langchain/google/node`) with `maxRetries: 0`, `maxOutputTokens: settings.output` (`4000` default).
  - For structured `"classification"` / `"segmentation"` tasks, forces **`temperature: 0`** and sets **`thinkingLevel: "minimal"`** for `gemini-3*` models (eliminating `>30s` hidden reasoning delays while keeping structured JSON output tokens fast and deterministic).
  - `transientRetry` retries HTTP `429`, `500`, `502`, `503`, `504`, **and** per-attempt `TimeoutError` (when the parent job `AbortSignal` wasn't cancelled) up to 3 times (`800ms`, `1600ms`, `3200ms` backoff).
- **`apps/api/src/modules/policy-index/model.ts` (`invokeLangChainStructured`):**
  - Caches `GoogleGenAI` (token counter) and `ChatGoogle` clients cleanly by API key / model / token limit.
  - Checks `countTokens` against `settings.input - 800` (`12,000` default) before invoking Gemini (`INDEX_INPUT_LIMIT` if exceeded).
  - Wraps each attempt in `AbortSignal.any([signal, AbortSignal.timeout(Math.max(env.AI_TIMEOUT_MS, 45_000))])`.
  - **Two-Layer Schema Defense:** Gemini receives simplified **`wire*Schema`** objects (`wireIntakeSchema`, `wireTocCategoriesSchema`, `wireHeadingCategoriesSchema` without min/max regex complexity that triggers Google's schema-state limit), then `normalizeIntakeRaw` / `normalizeCategoriesRaw` trims/deduplicates safely, and strict Zod (`intakeSchema`, `tocCategoriesSchema`, `headingCategoriesSchema`) + semantic grounding validators reject any invalid or out-of-range output (`INDEX_INVALID_OUTPUT`).
- **`apps/api/src/modules/policy-index/chain.ts` (`createCheckpointRunner` + `runIndexingWorkflow`):**
  - Checkpoints every phase (`INTAKE`, `TOC_INDEX`, `HEADING_INDEX`) in `PolicyIndexCheckpoint`: on resume or BullMQ retry, saved phases replay cleanly without extra LLM calls, while failed invalid JSON outputs can trigger bounded repair prompts up to `settings.repairs` (`repairs <= 1` default, max calls `2 + repairs`).
  - Chains steps cleanly using `@langchain/core/runnables`: `RunnableSequence.from([classifyStep, captureClassified, routeBranch])` where `routeBranch` uses `RunnableBranch` across the 4 document branches.

#### 3. Exact AI Inputs & Output Structures

| Phase | System Prompt Summary | Input Sent to Gemini | Grounded Output & Post-Processing |
| :--- | :--- | :--- | :--- |
| **`INTAKE`** | Classify PDF, detect TOC in pages `1..10`, extract `{ title, printedPage }` entries, verify `CIRCULAR_OR_AMENDMENT` quotes verbatim. | `{ fileName, pageCount, ownerConfirmedType, embeddedOutline (<=50), leadingPages (1..10) }` | `IntakeProposal`: `documentType`, `title`, `suggestedCategory`, `description`, `reason`, `evidencePages`, `hasToc`, `tocPages`, `tocEntries (<=120)`, `affectedTopics`, `amendmentFacts`, `reviewReasons`. `verifyIntake` verifies `evidencePages`/`tocPages` exist and `amendmentFacts[].quote` matches real DB page text. |
| **`TOC_INDEX`** | Group grounded TOC entries into clean Policy Categories (`Leave Policy`, `Travel Policy`, etc.), merging minor intro admin sections without splitting major policies. | `{ documentTitle, pageCount, maxCategories, tocEntries: [{ index, title, startPage, endPage, headingsPreview (<=6) }] }` | `TocCategoriesProposal`: `collectionTitle`, `collectionDescription`, `categories: [{ title, canonicalTopic, description, tocIndices, reviewReasons }]`. `finalizeTocCategories` merges `pageRanges` cleanly (preserving discontiguous ranges), sweeps ungrouped TOC entries so no page is lost, and attaches `headingsInRanges` (max 40 per category). |
| **`HEADING_INDEX`** | Fallback when `hasToc === false`: group ONLY DB heading candidates into high-level Policy Categories by `headingIndices`. | `{ documentTitle, pageCount, maxCategories, headings: [{ index, pageNumber, title, level }] }` (`<= 280` headings, zero prose) | `HeadingCategoriesProposal`: same collection shape using `headingIndices`. `finalizeHeadingCategories` finds each group's earliest DB heading page (`lowerBound`), sorts in PDF order, merges same-page starts, and sets `upperBound = nextStart - 1` (or `pageCount`). |

*(Note on `resolveTocEntries` in `digest.ts`: before `TOC_INDEX` runs, TypeScript sweeps page offsets `-5` through `+25`, scoring each offset by how many TOC entry titles match `>= min(2, titleWords)` tokens inside `digest.pages[printedPage + offset].normalizedText`, handling Roman front-matter offsets automatically without extra AI calls.)*

#### 4. Editing, Approval & Strictly Bounded PDF Reader (`draft.ts`, `service.ts`, `apps/web`)
- **`draft.ts` (`editCategoryDraft`):** Supports 6 versioned operations (`collection`, `rename` with optional `pageRanges`, `merge`, `split` at `splitPage`, `add`, `remove`), recalculates `startPage`/`endPage`/`pageRanges` via `mergePageRanges`, filters DB headings cleanly, updates `unassignedPages`, and enforces `settings.sections` (`50` max).
- **`service.ts` (`approve`):** Checks page boundaries `[1..pageCount]`, requires `acknowledgeUnresolved: true` if `quality` flags exist (`missingText`, `truncated`, `uncertainOrder`), writes `PolicyCollection` + `PolicyCategory[]` or `PendingAmendment`, freezes `PolicyIndexRevision.approvedAt` inside a `20s` transaction, and updates `PolicyIndexRun` + `ProcessingJob`.
- **`PolicyReaderPreview` + `PolicyCategoryEditor` (`apps/web/src/features/documents/`):**
  - Displays clean category rows, `formatPageRanges(ranges)` (`Pages 5–8, 67–68 · 6 pages`), and clickable detected sub-headings (`p.14`, `p.15`).
  - `PolicyReaderPreview` computes `allowedPages = expandPageRanges(category.pageRanges)` and strictly clamps `Previous` / `Next` and page-jump pills inside `allowedPages` (plus an explicit `Full PDF` unlock toggle), passing `highlight={null}` to `<PdfViewer>` for clean distraction-free reading.
- **`PolicyLibrary` (`/vault`):** Renders the navy vault banner, live search box across document names & category titles, bundle cards (`pageCount`, category count), page-range category rows deep-linking straight to `/documents/:id/review?category=<id>`, and pending amendments waiting for Milestone 5.

---

## 7. Complete API Endpoints, Error Codes & Frontend Usage Matrix

All client requests flow through `api()` (`apps/web/src/lib/api.ts`) → Next proxy `/api/[...path]` → Express (`/api/*`).

### Common Security & Validation Codes
- `400 VALIDATION_ERROR` / `INVALID_REQUEST` (Zod validation failure or malformed JSON)
- `401 UNAUTHENTICATED` / `SESSION_EXPIRED` / `SESSION_CHANGED` (missing/revoked cookie or switched tab account)
- `403 CSRF_REJECTED` (missing `Origin`, `X-PolicyDiff-Request: 1`, or `application/json`)
- `413 PAYLOAD_TOO_LARGE` / `PDF_TOO_LARGE` (`> 32kb` JSON mutation body or `> 25 MiB` PDF)
- `429 RATE_LIMITED` (express-rate-limit: 30/min on login & file mutations, 40/min on policy-index mutations)
- `503 SERVICE_UNAVAILABLE` / `NOT_READY` / `BUCKET_MUST_BE_PRIVATE` / `INDEX_NOT_CONFIGURED`

### Complete Endpoint Matrix

| Prefix & Route | Method | Auth + CSRF | Service & DB Tables Read/Written | Return Payload | Frontend Caller & Timing |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/health/live` | `GET` | Public | None | `{ status: "alive" }` | Render health probe |
| `/health/ready` | `GET` | Public | Postgres `SELECT 1` + Redis `ping()` | `{ status: "ready" }` or `503` | Infra readiness checks |
| `/api/auth/google` | `POST` | CSRF | `authService.login`: `User`, `Workspace`, `AuthSession` | `200 { user }` + `pd_session` cookie | `/login` submit |
| `/api/auth/me` | `GET` | Auth | `authService.authenticate`: `AuthSession`, `User` | `200 { user }` | `ProtectedShell` (mount, focus, 60s poll) |
| `/api/auth/me` | `PATCH` | Auth + CSRF | `authRepository.update`: `User` | `200 { user }` | `/settings` save profile |
| `/api/auth/logout` | `POST` | Auth + CSRF | `authRepository.revoke`: `AuthSession` | `204` + clears cookie | `/settings` sign out |
| `/api/workspaces/me` | `GET` | Auth | `authRepository.workspace`: `Workspace` | `200 { workspace }` | `/settings` display |
| `/api/files?offset=` | `GET` | Auth | `filesService.list`: `SourceDocument`, `PolicyIndexRun`, `ProcessingJob` | `200 { files, maxFileBytes }` | `/dashboard`, `/vault` (4s poll when active) |
| `/api/files/uploads` | `POST` | Auth + CSRF | `filesService.initiate`: `SourceDocument`, `UploadSession`, Supabase signed PUT | `201 { id, url, expiresAt }` | `/vault` upload step 1 |
| `/api/files/:id/finalize` | `POST` | Auth + CSRF | `filesService.finalize`: `UploadSession`, `SourceDocument`, `DocumentExtraction`, `ProcessingJob`, Storage metadata | `202 { job }` | `/vault` upload step 3 / `"Verify upload"` |
| `/api/files/:id` | `GET` | Auth | `filesService.detail`: `SourceDocument`, `ProcessingJob` (`EXTRACTION`) | `200 { file, job }` | `/documents/[id]` (4s poll when extracting) |
| `/api/files/:id/process` | `POST` | Auth + CSRF | `filesService.process(false)` | `202 { job }` | `/vault`, `/documents/[id]` |
| `/api/files/:id/retry` | `POST` | Auth + CSRF | `filesService.process(true)` | `202 { job }` | `/vault`, `/documents/[id]` |
| `/api/files/:id/reextract` | `POST` | Auth + CSRF | `filesService.reextract`: new `DRAFT` `DocumentExtraction` + `ProcessingJob` | `202 { job }` | `/documents/[id]` `"Re-extract PDF"` |
| `/api/files/:id/cancel` | `POST` | Auth + CSRF | `filesService.cancel`: `ProcessingJob`, `SourceDocument`, draft `DocumentPage`s | `204` | `/documents/[id]` `"Cancel processing"` |
| `/api/files/:id` | `DELETE` | Auth + CSRF | `filesService.remove`: `SourceDocument` (`DELETION_PENDING`), `ProcessingJob` | `202 { status }` | `/vault`, `/documents/[id]` delete |
| `/api/files/:id/read-url` | `GET` | Auth | `filesService.readUrl`: `SourceDocument` + Supabase `signedRead` | `200 { url, expiresIn }` | `<PdfViewer>` (`/documents/[id]`, `/review`) |
| `/api/files/:id/extraction` | `GET` | Auth | `filesService.published`: `DocumentExtraction` (`PUBLISHED`) | `200 { id, pageCount, qualityWarnings, outline, parserVersion }` | `/documents/[id]` outline inspector |
| `/api/files/:id/pages/:page?offset=` | `GET` | Auth | `filesService.page`: `DocumentPage` + 15 `DocumentTextBlock` rows | `200 { ..., blocks, nextOffset }` | `/documents/[id]` block list & highlight |
| `/api/jobs?offset=` | `GET` | Auth | `filesService.jobs`: `ProcessingJob` + `DocumentExtraction` + `PolicyIndexRun` | `200 { jobs }` | `/dashboard`, `/activity` (2.5s poll when active) |
| `/api/jobs/:id` | `GET` | Auth | `filesService.job`: `ProcessingJob` | `200 ProcessingSummary` | Job status lookup |
| `/api/policy-index/library?offset=` | `GET` | Auth | `policyIndexService.library`: `PolicyCollection`, `PolicyCategory`, `PendingAmendment` | `200 { collections, amendments }` | `/vault` `PolicyLibrary` cards & search |
| `/api/policy-index/documents/:id` | `GET` | Auth | `policyIndexService.detail`: `SourceDocument`, `DocumentExtraction`, `PolicyIndexRun`, `PolicyIndexRevision`, `ProcessingJob` | `200 Review` JSON | `/documents/[id]/review` (2s poll while active) |
| `/api/policy-index/documents/:id/runs` | `POST` | Auth + CSRF | `policyIndexService.start`: `PolicyIndexRun`, `ProcessingJob` (`POLICY_INDEX`) | `202 { runId }` | `/documents/[id]/review` Start / Retry / Re-index |
| `/api/policy-index/documents/:id/runs/:run/cancel` | `POST` | Auth + CSRF | `policyIndexService.cancel`: `PolicyIndexRun`, `ProcessingJob` | `204` | `PolicyIndexProgress` `"Cancel indexing"` |
| `/api/policy-index/documents/:id/runs/:run/draft` | `PATCH` | Auth + CSRF | `policyIndexService.edit`: `DocumentExtraction` digest + `PolicyIndexRevision` | `200 { id, version, content, approvedAt }` | `PolicyCategoryEditor` boundary/split/merge forms |
| `/api/policy-index/documents/:id/runs/:run/approve` | `POST` | Auth + CSRF | `policyIndexService.approve`: `PolicyIndexRevision` freeze, `PolicyCollection`, `PolicyCategory[]` or `PendingAmendment` | `200 { revisionId, status }` | `/documents/[id]/review` `"Approve policy index"` |

---

## 8. Monorepo Architecture (`apps/`, `packages/`, `pnpm`, `tsconfig`, ESLint)

### Workspace Dependency Graph

```text
policy-diff/ (Root Workspace)
├── apps/web (@policydiff/web)
│   ├── depends on -> @policydiff/contracts (workspace:*)
│   └── extends   -> packages/config/tsconfig.json
├── apps/api (@policydiff/api)
│   ├── depends on -> @policydiff/contracts (workspace:*)
│   ├── depends on -> @policydiff/database  (workspace:*)
│   └── extends   -> packages/config/tsconfig.json
└── packages/
    ├── contracts (@policydiff/contracts) -> Zod validation & TS types ONLY
    ├── database  (@policydiff/database)  -> Prisma 7 schema, migrations, PrismaPg client
    └── config    (@policydiff/config)    -> Base strict tsconfig.json
```

### Why Separate `package.json`, `tsconfig.json`, and `node_modules` Inside One Repo?
1. **Deploy Boundary Separation (Security + Bundle Size):**
   - Vercel deploys only `apps/web` (`Next.js`). Its `package.json` contains **zero** database drivers, Gemini keys, BullMQ, or Express libraries—just React, Next, PDF.js, Tailwind, React Query, Zustand, and `@policydiff/contracts`.
   - Render builds only `apps/api` (`tsup`). Its `package.json` contains Express, BullMQ, `ioredis`, `@langchain/core`, `@langchain/google`, `@google/genai`, `@supabase/supabase-js`, `pdfjs-dist`, `@policydiff/contracts`, and `@policydiff/database`.
   - **Zero code duplication for validation:** `@policydiff/contracts` exports raw TypeScript Zod schemas (`uploadRequestSchema`, `policyIndexEditSchema`, etc.) consumed on the frontend (`next.config.ts` `transpilePackages: ["@policydiff/contracts"]`) and bundled into the backend (`apps/api/tsup.config.ts` `noExternal: ["@policydiff/contracts"]`). Change one Zod schema or TypeScript field once, and both frontend and backend immediately enforce it at compile time!
2. **Shared Compiler Strictness (`packages/config/tsconfig.json`):**
   - Base config enforces `"strict": true`, `"target": "ES2022"`, `"module": "ESNext"`, `"moduleResolution": "Bundler"`, `"noEmit": true`.
   - `apps/api/tsconfig.json` adds `"include": ["src"]` (`tsup` emits JS into `dist/`).
   - `apps/web/tsconfig.json` adds `"DOM"`, `"jsx": "react-jsx"`, Next TypeScript plugin, and `"@/*": ["./src/*"]`.
   - `packages/database/tsconfig.build.json` compiles `src/index.ts` into `dist/` during `pnpm db:generate`.
3. **Why Sub-Packages Have Their Own `node_modules`:**
   - Each package gets symlinks inside its own `node_modules/` **only** for packages declared in that folder's `package.json`, plus symlinked workspace packages (`@policydiff/contracts` → `../../packages/contracts`).

### Why `pnpm` Instead of `npm` or `yarn`?
1. **Strict Dependency Isolation (No Phantom Imports):** `npm` flattens dependencies into the root `node_modules`, allowing `apps/web` to accidentally import packages installed only for `apps/api`. `pnpm` uses a strict symlinked store so a package can only import what is explicitly declared in its own `package.json`.
2. **Disk & CI Speed + Single Lockfile (`pnpm-lock.yaml`):** Every package deduplicates inside one global content-addressable store and installs identically with `pnpm install --frozen-lockfile`.
3. **Built-in Workspace Graph & Filtering:** Root scripts in `package.json` orchestrate targeted builds/runs (`pnpm --filter @policydiff/api build`, `pnpm --parallel --filter @policydiff/web --filter @policydiff/api dev`, `pnpm -r typecheck`).
4. **Hardening in `.npmrc` & `pnpm-workspace.yaml`:**
   - `.npmrc` enforces `save-exact=true` (no caret version drift) and `engine-strict=true` (paired with `"engines": { "node": ">=22.0.0 <27" }`).
   - `pnpm-workspace.yaml` restricts `onlyBuiltDependencies` strictly to `['@prisma/engines', 'prisma', 'esbuild', 'sharp']` so untrusted transitive dependencies cannot execute arbitrary `postinstall` build scripts.

---

## 9. GitHub Actions CI & Production Deployment (Render + Vercel)

### 1. Path-Filtered GitHub Actions CI (`.github/workflows/ci.yml`)
Runs on every `push` or `pull_request` to `master`:
- **Job 1 — `changes`:** Diffs `HEAD` vs PR base (or `HEAD^`) and outputs `api=true/false` and `web=true/false`:
  - `api=true` only when `apps/api/`, `packages/{contracts,database,config}/`, root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, or `eslint.config.mjs` changed.
  - `web=true` only when `apps/web/`, `packages/{contracts,config}/`, root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, or `eslint.config.mjs` changed.
- **Job 2 — `api` (conditional on `api == 'true'`):** Installs with `--frozen-lockfile` using Node `.node-version` (`24.24.0`), runs `pnpm db:generate`, `typecheck` on `contracts` + `database` + `api`, `eslint`, and `pnpm --filter @policydiff/api build`.
- **Job 3 — `web` (conditional on `web == 'true'`):** Installs with `--frozen-lockfile`, runs `typecheck` on `contracts` + `web`, `eslint`, and `pnpm --filter @policydiff/web build`.

### 2. Render Deployment (`render.yaml` + `apps/api/tsup.config.ts`)
- **Selective Trigger (`buildFilter`):** Rebuilds only when `apps/api/**`, `packages/**`, `package.json`, `pnpm-lock.yaml`, or `pnpm-workspace.yaml` change; ignores `**/*.md` and `docs/**` so Markdown/documentation updates never trigger wasted deploys.
- **Build Command:** `pnpm install --frozen-lockfile && pnpm db:generate && pnpm --filter @policydiff/api build`.
  - Runs `tsup`, bundling 3 ESM entrypoints for Node 22+ (`dist/server.js`, `dist/worker.js`, `dist/pdf-thread.js`) with `@policydiff/contracts` inlined (`noExternal`) and `pdfjs-dist` / `ioredis` / `bullmq` kept external (`external`) so PDF.js `cmaps/` & `standard_fonts/` load accurately via `import.meta.resolve`.
- **Start Command & Runtime:** Runs `pnpm --filter @policydiff/api start` (`node dist/server.js`) with `APP_MODE: combined` and monitors `healthCheckPath: /health/live`. `NODE_VERSION` is pinned to `24.24.0`. (`tsup` / Render filesystem stays read-only at runtime; do not run `corepack enable` in Render build commands.)
- **Environment Variables:** Uses `DATABASE_URL` (Supavisor transaction pooler port `6543`), `DIRECT_URL` (port `5432` for Prisma migrations), auto-generated `JWT_SECRET`, `WEB_ORIGIN`, `GOOGLE_CLIENT_ID`, TLS `REDIS_URL` (`rediss://`), `QUEUE_PREFIX=policydiff-prod`, Supabase keys + `policydiff-private` bucket, Gemini API key + model, and token/timeout limits.

### 3. Vercel Deployment (`apps/web/vercel.json` + `vercel-ignore.sh`)
- **Root Directory:** Configured to `apps/web` in Vercel.
- **Ignored Build Step (`vercel-ignore.sh`):** Inspects `$VERCEL_GIT_PREVIOUS_SHA` against `HEAD` across `.` (`apps/web`), `../../packages/contracts`, `../../packages/config`, `../../package.json`, `../../pnpm-lock.yaml`, and `../../pnpm-workspace.yaml`. If `git diff --quiet` reports zero differences (e.g., an API-only or database migration commit), `vercel-ignore.sh` exits `0` to cancel the Vercel build cleanly; otherwise exits `1` to build Next.js (`next build --webpack`).
- **Environment Variables:** `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (public browser OAuth client ID) and `API_INTERNAL_URL` (server-only Render HTTPS base URL used exclusively inside `/api/[...path]/route.ts`).

---

## 10. Line-by-Line Code Reading Roadmap

Follow this exact order to read the entire codebase with full context:

1. **Contracts & Database:**
   - [packages/database/prisma/schema.prisma](file:///d:/Coding%20files/policy-diff/packages/database/prisma/schema.prisma) → [packages/database/src/index.ts](file:///d:/Coding%20files/policy-diff/packages/database/src/index.ts)
   - [packages/contracts/src/index.ts](file:///d:/Coding%20files/policy-diff/packages/contracts/src/index.ts) → [packages/contracts/src/policy-index.ts](file:///d:/Coding%20files/policy-diff/packages/contracts/src/policy-index.ts)
2. **API Entry, Config, Security & Auth:**
   - [apps/api/src/config/env.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/config/env.ts) → [apps/api/src/infrastructure/logger.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/infrastructure/logger.ts) → [apps/api/src/lib/http-error.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/lib/http-error.ts)
   - [apps/api/src/bootstrap.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/bootstrap.ts) → [apps/api/src/server.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/server.ts) → [apps/api/src/worker.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/worker.ts) → [apps/api/src/app.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/app.ts)
   - [apps/api/src/middleware/csrf.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/middleware/csrf.ts) → [auth.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/middleware/auth.ts) → [error-handler.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/middleware/error-handler.ts)
   - [apps/api/src/modules/auth/google.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/auth/google.ts) → [repository.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/auth/repository.ts) → [service.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/auth/service.ts) → [routes.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/auth/routes.ts) → [workspaces/routes.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/workspaces/routes.ts)
3. **Upload, Storage, Queue & M2 PDF Extraction:**
   - [apps/api/src/infrastructure/storage.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/infrastructure/storage.ts)
   - [apps/api/src/modules/files/routes.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/files/routes.ts) → [repository.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/files/repository.ts) → [service.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/files/service.ts)
   - [apps/api/src/modules/files/queue.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/files/queue.ts) → [processing.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/files/processing.ts)
   - [apps/api/src/infrastructure/pdf/protocol.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/infrastructure/pdf/protocol.ts) → [parser.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/infrastructure/pdf/parser.ts) → [thread.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/infrastructure/pdf/thread.ts)
4. **LangChain + Gemini Policy Indexing:**
   - [apps/api/src/infrastructure/ai.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/infrastructure/ai.ts)
   - [apps/api/src/modules/policy-index/digest.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/digest.ts) → [model.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/model.ts) → [draft.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/draft.ts) → [chain.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/chain.ts)
   - [apps/api/src/modules/policy-index/worker.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/worker.ts) → [service.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/service.ts) → [routes.ts](file:///d:/Coding%20files/policy-diff/apps/api/src/modules/policy-index/routes.ts)
5. **Frontend Proxy, Auth Shell & Workspace Screens:**
   - [apps/web/src/app/api/[...path]/route.ts](file:///d:/Coding%20files/policy-diff/apps/web/src/app/api/[...path]/route.ts) → [apps/web/src/lib/api.ts](file:///d:/Coding%20files/policy-diff/apps/web/src/lib/api.ts) → [apps/web/src/features/auth/store.ts](file:///d:/Coding%20files/policy-diff/apps/web/src/features/auth/store.ts) → [protected-shell.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/auth/protected-shell.tsx) → [login.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/auth/login.tsx)
   - [apps/web/src/app/(workspace)/vault/page.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/app/(workspace)/vault/page.tsx) → [policy-library.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/documents/policy-library.tsx) → [page-format.ts](file:///d:/Coding%20files/policy-diff/apps/web/src/features/documents/page-format.ts)
   - [apps/web/src/app/(workspace)/documents/[id]/page.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/app/(workspace)/documents/[id]/page.tsx) → [pdf-viewer.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/documents/pdf-viewer.tsx)
   - [apps/web/src/app/(workspace)/documents/[id]/review/page.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/app/(workspace)/documents/[id]/review/page.tsx) → [policy-index-progress.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/documents/policy-index-progress.tsx) → [policy-category-editor.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/documents/policy-category-editor.tsx) → [policy-reader-preview.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/features/documents/policy-reader-preview.tsx)
   - [apps/web/src/app/(workspace)/dashboard/page.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/app/(workspace)/dashboard/page.tsx) → [activity/page.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/app/(workspace)/activity/page.tsx) → [settings/page.tsx](file:///d:/Coding%20files/policy-diff/apps/web/src/app/(workspace)/settings/page.tsx)
6. **Build, Lint, CI & Deploy:**
   - [package.json](file:///d:/Coding%20files/policy-diff/package.json) → [pnpm-workspace.yaml](file:///d:/Coding%20files/policy-diff/pnpm-workspace.yaml) → [.npmrc](file:///d:/Coding%20files/policy-diff/.npmrc) → [eslint.config.mjs](file:///d:/Coding%20files/policy-diff/eslint.config.mjs)
   - [apps/api/tsup.config.ts](file:///d:/Coding%20files/policy-diff/apps/api/tsup.config.ts) → [apps/web/next.config.ts](file:///d:/Coding%20files/policy-diff/apps/web/next.config.ts) → [.github/workflows/ci.yml](file:///d:/Coding%20files/policy-diff/.github/workflows/ci.yml) → [render.yaml](file:///d:/Coding%20files/policy-diff/render.yaml) → [apps/web/vercel.json](file:///d:/Coding%20files/policy-diff/apps/web/vercel.json) → [apps/web/vercel-ignore.sh](file:///d:/Coding%20files/policy-diff/apps/web/vercel-ignore.sh)
