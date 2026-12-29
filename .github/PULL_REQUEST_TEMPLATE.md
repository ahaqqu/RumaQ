<!-- Title: conventional commit style, e.g. "feat(web): ..." -->

## What changed & why

<!-- One or two paragraphs. Link the plan doc / issue, e.g. docs/plan/feature-name.md -->

## How to test

<!-- Exact commands a reviewer can run: ./scripts/test.sh unit server, ./scripts/test.sh unit web, manual steps -->

## Checklist

- [ ] `./scripts/test.sh unit` passes (add/adjust tests for behavior changes)
- [ ] `./scripts/style.sh --check` passes
- [ ] New/changed API routes: `./scripts/docs.sh` run, `server/openapi/` and `web/src/lib/api-types.gen.ts` committed
- [ ] New server behavior has PG17 tests under `server/`; new UI/E2E flow has specs under `web/e2e/`
- [ ] Docs updated if behavior/architecture changed
- [ ] No secrets or `.env` contents committed

## Screenshots (if UI changed)

<!-- Before/after, desktop + mobile if layout-relevant -->
