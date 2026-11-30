# RumaQ v2 — Phase 2 truth-contract hardening plan

> Parent: [#763](https://github.com/ahaqqu/RumaQ/issues/763) (Phase 2 — fresh platform core) · Program: [#758](https://github.com/ahaqqu/RumaQ/issues/758) · Program state: [v2-program-state.md](v2-program-state.md) · Addendum: [v2-phase2-design-addendum.md](v2-phase2-design-addendum.md)
>
> **Status: in implementation (2026-11-29).** This plan turns the 2026-11-29 Phase 2 review findings into tracked, merged fixes. The owner's scope decision governs it: **end-user functionality only** — what a person browsing the site can see or do. Performance, backups, capacity, monitoring, retention and documentation hygiene are explicitly deferred (§4) and must not leak into these slices.
>
> Review method of record: the v2 server suite on a real PostgreSQL 17 (`./scripts/test.sh unit server`, 358 pass / 0 fail), plus ten adversarial probes executed as the real `rumaq_app` role against a throwaway PG17 container and one live-socket probe against the shipped HTTP middleware. Every finding below was reproduced, not inferred. Probe scripts were temporary and are deleted; this document is their durable record.

## 1. Findings of record (all confirmed 2026-11-29)

| ID  | Finding                                                                                                  | Evidence (file:line)                                                                              | Reproduction result as `rumaq_app` / live                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | Every mutating request 403s behind a TLS-terminating proxy                                               | `server/src/platform/http/index.ts:45-54`, `:71-84`                                               | Shipped middleware: `POST` with `Origin: https://…` + `X-Forwarded-Proto: https` → 403 `cross_origin`; direct loopback → 204                        |
| W2  | One undeliverable outbox event starves every later one (no attempts cap, no dead-letter)                 | `server/src/core/ingest/repository.ts:111-146`, `server/src/modules/worker/index.ts:88-94`        | 2 poison + 1 good event, batch 2, 4 polls → poison claimed 8×, good delivered 0×                                                                    |
| W3  | `rumaq.allow_mutation` escape is in-band and settable by the app role                                    | `server/migrations/20261129000403_outbox.sql:38-64` (+6 triggers)                                 | `set_config('rumaq.allow_mutation','1',true)` in one transaction rewrote an `outbox_events` payload refused without it (DELETE stays grant-blocked) |
| W4  | Children of an accepted (even published) version stay mutable; `decided_by` rewritable                   | `server/migrations/20261129000504_offers.sql:90-119,188-191`                                      | Member price + second region inserted into a published version — the public read returned `member=1` immediately                                    |
| W5  | A complete campaign revision is not frozen (pages, tiles, dispositions still editable)                   | `server/migrations/20261129000503_campaigns.sql:108-136`                                          | Post-completion: extra page (2 of 1), undispositioned tile, tile flipped to `quarantined` — all allowed                                             |
| W6  | Vacuous tile accounting: a revision with zero tiles completes                                            | `server/migrations/20261129000503_campaigns.sql:108-136`                                          | 1 page, 0 tiles, completion allowed; no `discovered_tiles` exists                                                                                   |
| W7  | The one public read ignores evidence visibility                                                          | `server/src/core/publication/repository.ts:342-445`                                               | Offer whose only evidence is a `private` asset published and returned publicly with that hash                                                       |
| W8  | Source-mode/certification matrix (design §5.1) enforced nowhere; certification has no writer             | `server/src/core/publication/service.ts:160-193`, `server/src/core/sources/service.ts:58-75`      | `disabled` + `uncertified` source published and read publicly; `scheduled` set on an uncertified source; tile set `accepted` with no decision       |
| W9  | "Named human decision" is not structural: approver nullable, actor columns lack user FKs                 | `server/migrations/20261129000505_publication.sql:20-30`, `20261129000502_review.sql:27-36`       | Batch approved with `approved_by = NULL` via the legal path **committed and published**                                                             |
| W10 | Retention starvation: swept phantom rows can fill every batch; re-registered bytes instantly re-eligible | `server/src/core/evidence/repository.ts:85-101`, `server/src/platform/storage/retention.ts:30-73` | Pass 2 `skippedMissing=2, deleted=0` with a fresh candidate waiting; re-register inherits old `verified_at`                                         |
| W11 | `rumaq-vps` GitHub environment has no protection rules                                                   | GitHub API: `protection_rules: []`, `deployment_branch_policy: null`                              | Arming word `confirm=rumaq-app` is the only gate; any branch dispatchable                                                                           |

Improvements (I1–I9) and missing (M1–M6) items of the same review are listed with their disposition in §4; the full chat report of 2026-11-29 is the source. I6 (concurrent first-sign-in race → generic 400) rides slice T4 because it is user-facing.

## 2. Scope decision (owner, 2026-11-29)

Fix what changes end-user-visible behavior: real prices, evidence, campaign truth, publication approval, reachability, and the mutation paths users will use. Everything else keeps its recorded IDs and waits. The end-user impact/effort table (owner-approved ordering):

| Slice | Items              | End-user consequence if unsolved                                                                                     |  Impact   | Effort |
| ----- | ------------------ | -------------------------------------------------------------------------------------------------------------------- | :-------: | :----: |
| T1    | W4, W5, W6, W7, W9 | Unreviewed prices and private artifacts reach the public read; approvals unnamed; "complete" claims can silently rot | 5/4/3/3/3 |   2    |
| T2    | W2                 | From the first real consumer: one bad event stalls delivery — new approved offers stop appearing                     |     3     |   2    |
| T3    | W8                 | Offers from a disabled/uncertified store display publicly; kill switches do not stop publication                     |     3     |   2    |
| T4    | W1, I6             | Logout and every future mutation 403 behind nginx; rare opaque first sign-in failure                                 |    5/1    |  2/1   |
| T5    | M4                 | No real offer data can ever arrive — the catalog stays honestly empty                                                |     4     |   2    |
| H1    | M2                 | The new site is not reachable at all (nginx/TLS/DNS live in `ahaqqu/vps` + owner touchpoints)                        |     5     |   3    |

Execution order: **T1 → T2 → T3 → T4 → T5 → H1** (T1 first because wrong/unapproved data is the worst case while the fixes are cheapest; H1 lands with T4's proxy rule, not before it). One PR per slice, stacked or independent as each slice's diff allows; held-merge rules of the addendum §8 apply (work; hold merges for the owner).

## 3. Slices

### T1 — truth-contract schema hardening (W4, W5, W6, W7, W9)

One migration `20261129000601_truth_hardening.sql` plus code and tests. No live rows exist; no backward compatibility.

1. **W4 — children freeze.** BEFORE INSERT triggers on `app.offer_version_prices`, `app.offer_version_regions`, `app.offer_version_evidence`: refuse when the parent version's state is `accepted`, `superseded` or `rejected` (42501, the `rumaq.allow_mutation` escape pattern of its siblings). Children stay insertable in `draft`/`pending_review` — the acceptance trigger already requires them to exist at acceptance. Recreate `offer_versions_guard` so `decided_by`/`decided_at` are frozen once a version is past `pending_review`, except the machine's one exit (`accepted → superseded` may stamp `decided_at`).
2. **W5 — completion freezes the revision.** BEFORE INSERT triggers on `app.campaign_pages` and `app.source_tiles` refuse when the parent revision's `coverage_state = 'complete'`; BEFORE UPDATE on `app.source_tiles` refuses disposition/decision changes of a completed revision's tiles.
3. **W6 — declared tile accounting.** `alter table app.campaign_revisions add column discovered_tiles int check (discovered_tiles >= 0)`; the coverage trigger requires it non-null and equal to the counted tiles at completion; `registerCampaign` gains the parameter; `discovered_tiles` joins the revision's immutable identity list.
4. **W7 — the public read serves public evidence only.** `listCurrentOffers` joins `app.evidence_assets` and keeps only `visibility = 'public'` rows in `evidenceSha256Hex`.
5. **W9 — approver is structural.** CHECK on `app.publication_batches`: a batch in `approved`/`publishing`/`published` must name `approved_by`. Actor-column FKs to `private.users` are **deferred to Phase 5** (the admin surface is where actor identity becomes real; the synthetic-actor fixture semantics must be designed there) — recorded, not forgotten.

Acceptance: positive + negative tests per rule (child insert denied on accepted, allowed on draft; completion freezes; zero-tile completion now requires a declared count; private evidence hidden from the public read; NULL-approver commit refused). `schema-shape.test.ts` extended where its catalog lints cover the new constraints. Full `./scripts/test.sh unit server` green.

### T2 — outbox poison cap (W2)

Attempts ceiling + terminal dead-letter state on `app.outbox_events` (migration + claim/complete changes + worker loop behavior). Design constraint kept: at-least-once delivery, exactly-once effects unchanged; a dead-lettered event is observable (logged `error` + row state) and re-drivable by a repair migration. Tests: poison no longer starves; a dead-lettered event stops claiming; the good event delivers.

### T3 — source-mode/certification enforcement (W8)

`commitPublicationBatch`'s precondition gains `run_mode` and `certification_state` checks (design §5.1: `disabled`/`suspended` publish nothing; `manual_only` publishes approved batches only — the mode check belongs at this, the only publish site). `setRunMode` refuses `scheduled` unless the source is `certified`. Tests: disabled source cannot publish; uncertified source cannot go scheduled. The certification writer stays Phase 5 (no admin surface exists; the column stays unread by publication until then).

### T4 — proxy-aware mutations + sign-in race (W1, I6)

`platform/http`: the same-origin rule learns the deployment's public origin — compare against a configured trusted origin (env-provided per unit) or a trusted-proxy `X-Forwarded-Proto/Host` pair, never the raw socket URL; loopback direct calls keep working. `modules/account`: retry once on the first-sign-in 23505 race. Tests behind a simulated proxy. This slice is a hard prerequisite of H1.

### T5 — wire-contract cut (M4)

Promote `server/src/contract` to its package (the addendum's D2b path: promoted at the cut), freeze the tested internal schemas with fixtures. Its own slice per the addendum §3 ("the first item after Phase 2 exit" — pulled forward because the pipeline lane needs it before any user data exists).

### H1 — vps V3 nginx site + proxy verification (M2)

`ahaqqu/vps` slice: nginx routing for the v2 hostname, TLS, the trusted-client-IP rehearsal — together with T4's origin rule, verified with a real proxied mutation before the main-host cutover. Owner touchpoints: the DNS record and the certificate. Excluded from T1–T5 timing; started when T4 merges.

## 4. Deferred (recorded, not scheduled — NFR scope, owner decision 2026-11-29)

W3 (`allow_mutation` escape hardening) · W10 (retention cursor) · W11 (environment protection) · I1 (commit the as-built design record — the ~140 dangling citations to untracked local docs) · I2 (monitoring home) · I3–I5, I7–I9 (small hygiene) · M1 (vps V5 backups) · M3 (G2 capacity baseline — **untracked Phase 2 gate; must resurface at Phase 2 exit**) · M5 (real-migration rollback rehearsal) · M6 (Phase 2 exit review). Each keeps its finding ID from §1/the review; none blocks T1–T5.

## 5. Resume protocol (any session, any harness)

1. Read `docs/plan/v2-program-state.md` (Next action names this plan), then this file.
2. The tracking issue on the Delivery Kanban holds the slice statuses; every slice is one PR whose description lists its finding IDs and acceptance tests.
3. If a session dies mid-slice: the worktree branch carries committed work (`push-after-every-commit`); check `git log` on the slice branch against §3's acceptance list before redoing anything.
4. Merges are the owner's; an agent never merges a slice PR without approval.
