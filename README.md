# PolicyDiff 2.0

Google sign-in, a private policy vault, PDF upload, background text extraction and source preview are available in the Milestone 2 implementation.

## Run locally

Use Node `>=22.0.0 <27` (Render target `24.24.0`) and pnpm `10.34.10`. Keep credentials in the ignored API and web environment files. See [environment and deployment](docs/architecture/environment.md).

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:status
pnpm dev
```

For a database with a pending migration, apply it with `pnpm db:migrate` after review and approval. The configured development database was migrated on 2026-12-14.

Open http://localhost:3000/login. Sign in, go to the vault, and select a synthetic PDF. The Activity page shows the persisted processing outcome. The [manual checklist](docs/milestones/02-manual-acceptance.md) covers acceptance. The [completion record](docs/milestones/02-completion.md) tracks what was verified.

To run the API and worker separately, build first and run `pnpm start:api` and `pnpm start:worker` in separate terminals. For the combined deployment, use `APP_MODE=combined` with `pnpm start:combined`.
