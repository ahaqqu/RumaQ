---
name: admin-review
description: Use when asked to review pending admin queues, inspect or fix held tiles, check pipeline health / scrape diagnostics, fix product categories, merge duplicate products, resolve non-promo OCR flags or user reports, or publish RumaQ campaigns via the scoped admin Bearer CLI (`./scripts/admin-review.sh`). Never reads secrets or mutates store certification / scheduled run-mode. Triggers: admin review, pending review, held tiles, fix and publish promos, non-promo flags, user reports, publish campaign, pipeline health, scrape diagnostics, fix product category, merge duplicate products.
---

# Admin Review

End-to-end admin review, remediation, and publication workflow for RumaQ using the zero-secret CLI wrapper `./scripts/admin-review.sh`. Every request is audited under the dedicated `ADMIN_AGENT_ACTOR_ID` actor (`00000000-0000-0000-0000-000000000002`, `requestId: "admin-agent"`).

## Pre-flight & Auth Boundary

- **One entrypoint:** run all API calls through `./scripts/admin-review.sh`. It reads `~/.config/rumaq/admin-agent.env` (override via `RUMAQ_ADMIN_AGENT_ENV_FILE`) internally and never prints or passes the raw token on argv.
- **If `./scripts/admin-review.sh status` fails with missing token or `401`:** stop immediately and ask the owner to complete action **`AT1`** in `docs/MANUAL_ACTIONS.md` (local-only owner inbox: run `./scripts/admin-review.sh init-token`, put `RUMAQ_ADMIN_AGENT_TOKEN_HASH` in `/etc/rumaq-app/web-api.env`, restart `rumaq-web-api.service`). Never debug by reading env files.
- **Server-enforced boundary (`A2`):**
  - **Allowed:** all review reads/decisions, pipeline-health diagnostics, product lookup/edits/merge, auto-publish / batch publish, rescue-publish / rescue-split-publish, offer edit/hide/restore, non-promo flags, user reports, and store visibility (`hidden` ↔ `public`).
  - **Hard-blocked (`403`, human-only):** `POST /api/admin/sources/:storeSourceId/certify` and `POST /api/admin/sources/:storeSourceId/run-mode` (`scheduled` / `manual_only` / `disabled` / `suspended`). These are intentionally omitted from `scripts/admin-review.ts`.
- **Store visibility rule:** **NEVER** flip a `hidden` store to `public` unless the user explicitly asked to make that store public in their prompt.
- **Dry-run support:** if the user asks to "inspect without publishing" (or similar), run read commands and `--dry-run` only — stop before any live mutation and present the proposed plan.

## Exact Command Reference

### Read commands

```bash
./scripts/admin-review.sh status
./scripts/admin-review.sh pipeline-health [--store=<code>]
./scripts/admin-review.sh queues [--queue=<q>] [--state=<open|decided|all>] [--revision=<uuid>] [--limit=<1..200>]
./scripts/admin-review.sh task <taskId>
./scripts/admin-review.sh compact-queue <revisionId> [--limit=<1..100>]
./scripts/admin-review.sh pages <revisionId>
./scripts/admin-review.sh page-tiles <revisionId> <pageNo>
./scripts/admin-review.sh held-tiles <revisionId> [--reason=<r>] [--q=<search>] [--page=<n>] [--limit=<1..200>] [--offset=<n>]
./scripts/admin-review.sh report <revisionId>
./scripts/admin-review.sh sources
./scripts/admin-review.sh categories
./scripts/admin-review.sh products [--q=<search>] [--category-slug=<slug>] [--include-merged=<true|false>] [--page=<n>] [--limit=<1..100>]
./scripts/admin-review.sh product <productId>
./scripts/admin-review.sh live-offers [--status=<live|hidden>] [--q=<search>] [--store-source-id=<uuid>] [--has-open-reports=<true|false>] [--page=<n>] [--limit=<1..100>]
./scripts/admin-review.sh reports [--status=<open|resolved|dismissed|all>] [--offer-id=<uuid>] [--page=<n>] [--limit=<1..100>]
./scripts/admin-review.sh non-promo-flags [--status=<open|acknowledged|filter_updated|all>] [--store-code=<code>] [--limit=<1..200>]
./scripts/admin-review.sh download-evidence <url> <outPath>
```

Notes:

- `task <taskId>` includes `campaignContext.sourceCaption` and `campaignContext.sourcePermalink` alongside `brochurePage`, `rawExtraction`, `sourceTile`, `extractionItem`, `identityCandidates`, `product`, `categorySuggestion`, `imageCandidates`, and `availableCategories`.
- `pages <revisionId>` includes `sourceCaption` and `sourcePermalink` at the revision root.
- `product <productId>` returns canonical `product` (including current `version`), `counts`, `aliases`, `recentOffers`, `mergedFromProductIds`, and `mergedIntoProduct`.
- `download-evidence` accepts only `https://media.rumaq.ahaqqu.com/public/<64-hex>` (no query/hash, no redirects, no `Authorization` or `Cookie` header, 30s timeout, 20 MiB cap, SHA-256 verified against the URL hash before atomic write).

### Mutation commands

All mutations accept `--dry-run` (prints `{ dryRun, method, path, body }`) and exactly one payload source: `--json='<str>'`, `--file=<path>`, or `--stdin`.

- `decide-extraction <taskId>` → `POST /api/admin/review/tasks/:taskId/extraction-decision`
- `reopen-task <taskId>` → `POST /api/admin/review/tasks/:taskId/reopen`
- `decide-identity <taskId>` → `POST /api/admin/review/tasks/:taskId/identity-decision`
- `decide-category <taskId>` → `POST /api/admin/review/tasks/:taskId/category-decision`
- `update-product <productId>` → `PATCH /api/admin/products/:productId`
- `merge-product <sourceProductId>` → `POST /api/admin/products/:sourceProductId/merge`
- `bulk-accept <revisionId>` → `POST /api/admin/review/revisions/:revisionId/bulk-accept`
- `batch-approve <revisionId>` → `POST /api/admin/review/revisions/:revisionId/batch-approve`
- `auto-publish <revisionId>` → `POST /api/admin/review/revisions/:revisionId/auto-publish`
- `complete-revision <revisionId>` → `POST /api/admin/campaigns/revisions/:revisionId/complete`
- `create-batch` → `POST /api/admin/publication-batches`
- `approve-batch <batchId>` → `POST /api/admin/publication-batches/:batchId/approve`
- `commit-batch <batchId>` → `POST /api/admin/publication-batches/:batchId/commit`
- `rescue-publish <sourceTileId>` → `POST /api/admin/tiles/:sourceTileId/rescue-publish`
- `rescue-split-publish <sourceTileId>` → `POST /api/admin/tiles/:sourceTileId/rescue-split-publish`
- `update-offer <offerId>` → `PATCH /api/admin/offers/:offerId`
- `hide-offer <offerId>` → `POST /api/admin/offers/:offerId/hide`
- `restore-offer <offerId>` → `POST /api/admin/offers/:offerId/restore`
- `flag-non-promo` → `POST /api/admin/non-promo-flags`
- `resolve-non-promo <flagId>` → `POST /api/admin/non-promo-flags/:flagId/resolve`
- `resolve-report <reportId>` → `POST /api/admin/reports/:reportId/resolve`
- `set-visibility <storeSourceId>` → `POST /api/admin/sources/:storeSourceId/visibility`

### Verified example payloads (`server/src/modules/admin/schemas.ts`)

Always fetch current `version` (`expectedVersion`) from `task`, `sources`, or `report` first.

**`decide-extraction <taskId>`** (`accept_tile` | `reject_tile` | `split_tile` | `request_reextract`):

```json
{
  "decision": "accept_tile",
  "expectedVersion": 1,
  "edits": {
    "prices": [{ "basis": "shelf", "amountIdr": 25000 }],
    "validFrom": "2026-12-20",
    "validUntilInclusive": "2026-12-27"
  }
}
```

```json
{
  "decision": "reject_tile",
  "expectedVersion": 1,
  "reasonCode": "non_promo_content",
  "notes": "Announcement slide, not a priced promo."
}
```

```json
{
  "decision": "split_tile",
  "expectedVersion": 1,
  "lines": [
    {
      "name": "Produk A 500 g",
      "brand": "BrandX",
      "sizeValue": 500,
      "sizeUnit": "g",
      "prices": [{ "basis": "shelf", "amountIdr": 18000 }],
      "validFrom": "2026-12-20",
      "validUntilInclusive": "2026-12-27"
    }
  ]
}
```

**`decide-identity <taskId>`** (`attach_existing_product` | `create_and_approve_product` | `reject_identity` | `split_tile`):

```json
{
  "decision": "attach_existing_product",
  "expectedVersion": 1,
  "productId": "<uuid>",
  "createAlias": true,
  "retailerScopedAlias": false
}
```

```json
{
  "decision": "create_and_approve_product",
  "expectedVersion": 1,
  "product": {
    "name": "Brand Produk Varian 500 g",
    "brand": "Brand",
    "sizeValue": 500,
    "sizeUnit": "g",
    "sizeLabel": "500 g",
    "packCount": 1,
    "variant": "Varian"
  },
  "categoryDecision": { "action": "set_category", "categorySlug": "daging-sapi" }
}
```

(`sizeUnit`: `"g" | "ml" | "pcs"`. `categoryDecision.action`: `"accept_suggested" | "set_category" | "leave_uncategorized"`.)

**`decide-category <taskId>`** (`set_category` | `leave_uncategorized`):

```json
{ "decision": "set_category", "expectedVersion": 1, "categorySlug": "daging-sapi" }
```

**`update-product <productId>`** (optional `"categorySlug"`: `string | null`, validated against `categories`; returns `409` on stale `expectedVersion` or already-merged product):

```json
{
  "expectedVersion": 2,
  "name": "Brand Produk Varian 500 g",
  "brand": "Brand",
  "sizeValue": 500,
  "sizeUnit": "g",
  "sizeLabel": "500 g",
  "categorySlug": "daging-sapi"
}
```

**`merge-product <sourceProductId>`** (always fetch both `product <sourceProductId>` and `product <targetProductId>` first for their current `version`):

```json
{
  "targetProductId": "<uuid>",
  "expectedSourceVersion": 2,
  "expectedTargetVersion": 3,
  "createAlias": true,
  "notes": "Duplicate SKU created with alternate phrasing."
}
```

Merge semantics:

- `createAlias` defaults to `true` (adds the source product's name/brand text as a global active alias on the target product).
- Auto-backfills `null` `categorySlug` and `imageSha256Hex` on `targetProductId` from `sourceProductId` (when `imageSha256Hex` is backfilled, pending image candidates on target are rejected; otherwise pending source candidates are cloned to target when target still has no image).
- Repoints personal-state rows across tenants (watchlists with deduplication, shopping lists, pantry items).
- Offer pointer handling: live public offers on `complete` enabled revisions are published via one consolidated publication batch; withdrawn, hidden, or non-public offer pointers are swapped in place preserving their withdrawal/visibility state; unpublished accepted and pending offer versions are repointed directly.
- Returns `400` on self-merge and `409` on already-merged source or target, stale `expectedSourceVersion` / `expectedTargetVersion`, unapproved target (when source is approved or has accepted offers), or an active alias conflict pointing to a different product.

**`auto-publish <revisionId>`**:

```json
{ "maxTasks": 50 }
```

**`rescue-publish <sourceTileId>`** (provide **exactly one** of `productId` or `product`; `amountIdr` integer `100..50000000`; `sizeValue` and `sizeUnit` both null or both non-null):

```json
{
  "product": {
    "name": "Brand Produk 500 g",
    "brand": "Brand",
    "sizeValue": 500,
    "sizeUnit": "g",
    "sizeLabel": "500 g",
    "categorySlug": "daging-sapi"
  },
  "prices": [{ "basis": "shelf", "amountIdr": 45000 }],
  "validFrom": "2026-12-20",
  "validUntilInclusive": "2026-12-27"
}
```

**`rescue-split-publish <sourceTileId>`** (`lines`: 2..20 items):

```json
{
  "lines": [
    {
      "name": "Produk A 250 g",
      "sizeValue": 250,
      "sizeUnit": "g",
      "categorySlug": "daging-sapi",
      "prices": [{ "basis": "shelf", "amountIdr": 25000 }],
      "validFrom": "2026-12-20",
      "validUntilInclusive": "2026-12-27"
    },
    {
      "name": "Produk B 500 g",
      "sizeValue": 500,
      "sizeUnit": "g",
      "categorySlug": "daging-sapi",
      "prices": [{ "basis": "shelf", "amountIdr": 45000 }],
      "validFrom": "2026-12-20",
      "validUntilInclusive": "2026-12-27"
    }
  ]
}
```

**`flag-non-promo`**:

```json
{
  "campaignRevisionId": "<uuid>",
  "pageId": "<uuid-or-null>",
  "sourceTileId": "<uuid-or-null>",
  "notes": "Operational holiday notice."
}
```

**`resolve-non-promo <flagId>`** (`status`: `"acknowledged" | "filter_updated"`):

```json
{ "status": "acknowledged", "notes": "Rejected tile and confirmed caption is non-promo." }
```

**`resolve-report <reportId>`** (`status`: `"resolved" | "dismissed"`):

```json
{ "status": "resolved" }
```

**`set-visibility <storeSourceId>`** (`publicVisibility`: `"public" | "hidden"` — only flip to `"public"` when explicitly instructed by the owner):

```json
{ "publicVisibility": "hidden", "expectedVersion": 3 }
```

## Pipeline Health Diagnostics

Run `./scripts/admin-review.sh pipeline-health [--store=<code>]` (optional `--store=<code>`: lowercase slug matching `/^[a-z0-9][a-z0-9-]{1,63}$/`) for a read-only per-store health snapshot.

- **`latestScheduledStatus`** (nullable until scheduled-tick telemetry is populated in Slice 2a):
  - **Non-failing:** `ok`, `noop`, `skipped`, `paused_mid_run`
  - **Failing (sets `last_scheduled_failed`):** `sentinel`, `auto_publish_incomplete`, `budget_aborted`, `error`
  - Check `exitCode`, `reason`, `sentinelOrErrorCode`, `errorMessage`, `runModeObserved`, `durationMs`, `revisionsFound`, `revisionsSkipped`, `revisionsExtracted`, `offersPublished`, `tilesHeld`, `nonPromoDetected`, `spendUsd`, `maxSpendUsd`, `callsUsed`, `pipelineReleaseRef`, and `recordedAt`.
- **`latestRuns`** (`discover`, `extract`, `reprocess`): each entry reports `runId`, `commandKind`, `status` (terminal: `published`, `succeeded`, `failed`, `cancelled`), `pipelineReleaseRef`, `revisionId`, `quarantined`, `createdAt`, and `latestEvent` (`seq`, `eventType`, `recordedAt`, `payload`). Legacy completion events (`discovery.completed`, `extraction.completed`, `reprocess.completed`) count as completed when evaluating staleness.
- **`anomalyFlags` (all 8):**
  - `no_active_campaign` — `public` or `scheduled` store has `activeCampaignCount === 0` as of `asOfWibDate`.
  - `no_recent_revision_7d` — `scheduled` store has no revision or its latest revision is older than 7 days.
  - `partial_capture_stuck` — `stuckCapturingCount > 0`.
  - `coverage_blocked` — latest revision `coverageState` is `coverage_failed` or `review_required`.
  - `open_non_promo_flags` — `openNonPromoFlagsCount > 0`.
  - `last_scheduled_failed` — `latestScheduledStatus.status` is `error`, `sentinel`, `auto_publish_incomplete`, or `budget_aborted`.
  - `last_run_non_terminal` — any latest `discover`/`extract`/`reprocess` run is non-terminal with last activity older than 6 hours (and not a legacy completion event).
  - `run_quarantined` — any latest `discover`/`extract`/`reprocess` run has `quarantined === true`.
- **Scope boundary:** triggering scrapes, `POST .../certify`, and `POST .../run-mode` remain out of scope (`403` human-only). Diagnose and report anomalies; escalate to the owner when pipeline execution, certification, or run-mode changes are needed.

## Autonomous End-to-End Playbook (`A3`)

1. **Snapshot:** run `./scripts/admin-review.sh status` and `pipeline-health` (if needed for scrape diagnostics), and check `sources` for `hidden`, `disabled`, or `suspended` stores, plus open `queues`, `nonPromoFlags`, `reports`, and `pendingRevisions`.
2. **Load full context:** for each pending (or requested) revision:
   - Run `pages <revisionId>`, `queues --revision=<revisionId> --state=open --limit=200`, and `held-tiles <revisionId> --limit=200`.
   - Fetch `task <taskId>` for every task needing inspection — read `campaignContext.sourceCaption`, `campaignContext.sourcePermalink`, `rawExtraction`, `validatorWarnings`, `identityCandidates`, and `categorySuggestion`.
   - Load valid taxonomy slugs once via `./scripts/admin-review.sh categories`.
3. **Visual verification:** whenever a tile has validator warnings, quarantine status, ambiguous price/size/date, multi-SKU layout, or a suspicious title:
   - Download the brochure page or tile evidence via `./scripts/admin-review.sh download-evidence <publicUrl> <scratchDir>/<file>` (use a conversation scratch directory; delete scratch images after finishing).
   - Inspect the image directly with `read_file` alongside `sourceCaption` and neighboring slides.
4. **Apply truth-first decisions:**
   - **`missing_validity`:** ground dates from neighboring slides or `sourceCaption` (e.g., _Periode promo_, _Periode pemesanan_). Never invent dates.
   - **Multi-SKU / `multi_variant_requires_split`:** split only when **every** child SKU's price and size are visibly grounded; otherwise leave held/rejected.
   - **Non-promo / long-term pre-order _arisan_:** announcements, store-hours notices, and long-term pre-order _arisan_ posts (e.g., _Arisan Daging Lebaran_) should be rejected with `reasonCode: "non_promo_content"` (and optionally flagged via `flag-non-promo`) and called out in the final summary unless the owner explicitly requested listing them.
   - **`identity` & `category`:** attach to an exact matching existing product or create a clean canonical product (`Brand + Product Name + Variant + Size/Pack`), using only exact slugs from `categories`.
   - **Unresolvable prices (`member_only_no_shelf_price`, `harga_mulai_unresolved_variant`, `illegible_price`):** never fabricate a shelf price or guess illegible digits — keep held/rejected and report the reason.
   - **Images:** do not add missing product images or trigger/plan image enrichment/backfill. Only correct a wrong or mismatched image using an existing verified candidate for that product; never invent, fetch, or generate images. Leave missing images empty until image enrichment is reworked and explicitly re-enabled.
5. **Publish:**
   - Run `auto-publish <revisionId> --json='{"maxTasks":50}'` in chunks until `remainingCount === 0` or only intentional holds remain (or use `complete-revision` + `create-batch` / `approve-batch` / `commit-batch` for explicit batch control).
   - For held tiles on already-`complete` revisions that you have visually verified and grounded, use `rescue-publish` or `rescue-split-publish`.
   - Resolve handled `reports` and `non-promo-flags` cleanly.
6. **Post-publish catalog cleanup (when needed):**
   - **Category fix:** locate the product with `products --q=<search>` (or via `live-offers`), inspect current `version` with `product <productId>`, confirm the exact slug in `categories`, then run `update-product <productId>` with `expectedVersion` and `categorySlug` (or `null` to uncategorize).
   - **Duplicate-SKU merge:** inspect both rows with `product <sourceProductId>` and `product <targetProductId>`, confirm the active approved survivor is `targetProductId`, run `merge-product <sourceProductId>` with `--dry-run` first, then execute with `expectedSourceVersion`, `expectedTargetVersion`, `createAlias: true`, and concise `notes`. Re-read `product <targetProductId>` (and confirm source shows `mergedIntoProductId`).
7. **Verify live & report:**
   - Confirm public API reflects published output: `https://rumaq.ahaqqu.com/api/v1/meta`, `/api/v1/campaigns`, `/api/v1/offers`.
   - Return one concise structured summary covering: **published**, **fixed**, **split**, **rejected/held (with reasons)**, **category fixes / product merges**, **non-promo flags / reports resolved**, and **store visibility** (explicitly noting any `hidden` store left untouched).

## Hard Guardrails

- Never read `~/.config/rumaq/admin-agent.env` or any `.env` file; never echo, log, or paste tokens or cookies.
- Never invent prices, dates, brands, sizes, or categories.
- Never attempt `certify` or `run-mode` changes (human-only, server-blocked `403`).
- Never flip a `hidden` store to `public` unless explicitly requested by the owner.
- Never add missing product images or trigger/plan image enrichment; leave missing images empty until image enrichment is reworked and explicitly re-enabled. Only fix wrong/mismatched images with existing verified candidates.
- Keep public repo records (issues, PRs, docs, comments) free of secrets, VPS IPs, and personal host paths.
