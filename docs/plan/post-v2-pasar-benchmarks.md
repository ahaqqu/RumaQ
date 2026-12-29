# Post-v2 Spike 1 — Jabodetabek Pasar Benchmarks & Baseline Pricing Spec

> **Status:** Owner-approved research & direction (2026-12-30) · **Scope:** Jabodetabek (`DKI Jakarta`, `Depok`, `Bekasi`, `Bogor`, `Tangerang`) · **Mode:** Solo-utility first, fully automated, zero human admin review, zero LLM/OCR cost.
>
> **Locked Owner Decisions (2026-12-30):**
>
> 1. **Geography:** Start in **Jabodetabek** first.
> 2. **Solo-first, zero-admin:** No manual admin review queue — enforce strict automated fail-closed data-quality gates.
> 3. **Bodetabek fallback for IPJ-exclusive items:** For Depok, Bekasi, Bogor, and Tangerang users viewing commodities published only by Info Pangan Jakarta (e.g., `MinyakKita`, fish, LPG 3 kg, vegetables), display DKI Jakarta's price explicitly badged as **`Acuan DKI Jakarta`** (never mislabeled as city-native).
> 4. **UI/UX preview gate:** Review and approve an interactive UI/UX mockup demonstrating user value before implementing frontend PR 3.
> 5. **Next tracks queued after Spike 1:** Add **Hari-Hari Pasar Swalayan** and **Lotte Grosir / Lotte Mart** store sources; **defer receipt OCR**.

---

## 1. Why This Matters to Ibu Rumah Tangga (User Value Model)

Supermarket brochure promos cover only part of a household's grocery spend, and a printed promo price alone does not answer the core question every _ibu rumah tangga_ (IRT) asks: **"Ini beneran murah nggak dibanding harga pasar biasa?"**

Live pasar benchmarks solve four concrete daily problems with **zero cold-start**:

1. **Pre-Market Fair-Price Check (_Cek Patokan Sebelum ke Pasar_):** Before leaving for the _pasar pagi_, check today's fair market rate in their city (`DKI Jakarta`, `Depok`, `Bekasi`, `Bogor`, `Tangerang`) to spot spikes (e.g., cabai, bawang, telur) and avoid being overcharged (_getok harga_).
2. **Wholesale Early Warning (_Sinyal Pasar Induk / Grosir_):** PIHPS `tier=3` (_Pedagang Besar_) leads retail pasar by 2–5 days. Showing the wholesale trend tells shoppers whether to **buy now** (wholesale rising) or **buy only what's needed today** (wholesale falling — retail will follow down).
3. **Promo-vs-Pasar Reality Check (Inside `/promos` & `/products/:id`):** When browsing a supermarket brochure offer for a staple (e.g., `Telur Ayam Negeri 1 kg Rp 29.900` or `Cabai Merah Keriting 250 g`), RumaQ shows the unit-scaled pasar benchmark and official government **HET/HAP** ceiling side-by-side so the shopper instantly knows whether the supermarket promo actually beats going to the pasar.
4. **Smarter Shopping Split (Inside `/shopping`):** Helps shoppers decide which items on their list are worth grabbing at the supermarket promo versus buying at the local pasar/agen.

---

## 2. Live-Verified Official Data Sources (Probed 2026-12-30)

All primary endpoints were empirically probed live on `2026-12-30` and returned **HTTP 200 pure JSON**, **zero authentication**, and fresh **`2026-12-29`** observations.

### 2.1 Primary Source A — PIHPS Bank Indonesia (All 5 Jabodetabek Cities + 3 Market Tiers)

- **Endpoint:** `GET https://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetGridDataDaerah`
  - Do **not** use `hargapangan.id` (returned `HTTP 521` origin down in live test).
- **Headers:** `Accept: application/json`, `X-Requested-With: XMLHttpRequest`, `Referer: https://www.bi.go.id/hargapangan/TabelHarga/PasarTradisionalDaerah`
- **Market Tiers (`price_type_id`):**
  - `1` → `market_retail` (_Pasar Tradisional_)
  - `2` → `modern_retail` (_Pasar Modern_)
  - `3` → `market_wholesale` (_Pedagang Besar_ — wholesale/induk leading indicator)
- **Jabodetabek Area Mapping (verified via `GetRefRegency`):**

| RumaQ `area_code` | Display Name   | `province_id` |        `regency_id`         | Tiers (`1`, `2`, `3`) |
| :---------------- | :------------- | :-----------: | :-------------------------: | :-------------------: |
| `dki-jakarta`     | DKI Jakarta    |     `13`      | `34` _(Kota Jakarta Pusat)_ |     All verified      |
| `kota-depok`      | Kota Depok     |     `12`      |            `32`             |     All verified      |
| `kota-bekasi`     | Kota Bekasi    |     `12`      |            `30`             |     All verified      |
| `kota-bogor`      | Kota Bogor     |     `12`      |            `31`             |     All verified      |
| `kota-tangerang`  | Kota Tangerang |     `11`      |            `26`             |     All verified      |

- **Parser rules:**
  - Strip `,` from numeric strings (`"17,350"` → `17350`).
  - Skip `"-"` cells (holidays/weekends) — never coerce to `0`. Always fetch a 7-day rolling window (`start_date = today - 7d`, `end_date = today`) so holiday runs retain the latest valid date.
  - Ingest `level === 2` rows (21 specific commodities) and ignore `level === 1` group rollups.

### 2.2 Primary Source B — Info Pangan Jakarta (44 DKI Jakarta Commodities)

- **Endpoint:** `GET https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities`
- **Performance:** `HTTP 200`, ~227 ms, 17.4 KB JSON, zero auth, fresh up to `2026-12-29`.
- **Coverage Advantage:** Adds 23 everyday household items PIHPS lacks (`MinyakKita`, `Tepung Terigu`, `Garam Dapur`, `Kentang`, `Tomat Buah`, `Kelapa Kupas`, `Ikan Kembung`, `Ikan Lele`, `Ikan Bandeng`, `Ikan Mas`, `Gas Elpiji 3kg`, `Kacang Kedelai`, fruits).
- **Critical Live Data-Quality Defect Caught:** Raw `lowest_price` and `highest_price` contain severe enumerator typos (e.g., `Bawang Merah highest_price = 450000`, `Minyak Curah lowest_price = 2000`, `Ikan Bandeng highest_price = 500000`, `Gula Pasir lowest_price = 2000`), whereas `avg_price` / `newest_price` are clean.
  - **Rule:** Store `avg_price` as `price_idr`. Persist `lowest_price`/`highest_price` only in audit columns (`source_raw_min_idr`, `source_raw_max_idr`) and **never render raw IPJ min/max publicly**.

### 2.3 Secondary / Deferred Sources

- **SP2KP Kemendag (`GET https://api-sp2kp.kemendag.go.id/report/api/hnt/history-series`):** Verified `HTTP 200` (167 ms, fresh `2026-12-29`), keyless national HNT series; optional national anomaly check later (regional endpoints returned `401`).
- **Rejected / Unreliable in Live Probes:** `hargapangan.id` (`521`), `silinda.jabarprov.go.id` (`403` JabarCloud WAF), `api-panelhargav2.badanpangan.go.id` (`>15 s` timeout), `pibc.foodstation.co.id` (homepage header stale at `June 01, 2025`).

---

## 3. Baseline Price Definition (Truth Contract Compliance)

Per [`docs/plan/v2-design.md`](v2-design.md) §2.2, RumaQ never fabricates a "normal price" and never mixes market benchmarks into store-to-store `"Termurah dari N toko"` brochure claims.

- **Tier 1 — Verified Brochure Offer (`app.published_current`):** Exact store/product/validity backed by brochure crop proof.
- **Tier 2 — Official Pasar Benchmark (`app.market_benchmarks`):** Clearly badged `Patokan Pasar` with source (`Info Pangan Jakarta` or `PIHPS Bank Indonesia`), area (`DKI Jakarta` / `Kota Depok` / `Acuan DKI Jakarta`), and exact `observed_date`.
- **Official Government Reference (`HET` / `HAP`):** Displayed as a fixed regulatory ceiling (`HET Rp 15.700/L`, `HET Rp 30.000/kg`) with explicit `regulation_ref`.
- **Wholesale Floor (`market_wholesale`, PIHPS `tier=3`):** Shown strictly as a trend/spread context (_"Harga grosir induk"_), never directly compared 1:1 as a retail target price.

---

## 4. Canonical Commodity Master Table (`app.commodities` — Initial 28 Staples)

| `slug`                 | Display Name (ID)          | `category_group` | `base_unit` | IPJ `commodity_id` | PIHPS `name` (`level=2`)          | HET / HAP (Zona 1, 2026)   | Plausible Band (IDR) |
| :--------------------- | :------------------------- | :--------------- | :---------: | :----------------: | :-------------------------------- | :------------------------- | :------------------: |
| `beras-medium`         | Beras Medium               | `beras`          |    `kg`     |       `114`        | `Beras Kualitas Medium I`         | HET `13.500`               |   `8.000 – 25.000`   |
| `beras-premium`        | Beras Premium              | `beras`          |    `kg`     |        `6`         | `Beras Kualitas Super I`          | HET `14.900`               |  `10.000 – 30.000`   |
| `beras-bawah`          | Beras Kualitas Bawah       | `beras`          |    `kg`     |        `3`         | `Beras Kualitas Bawah I`          | _(SPHP 12.500)_            |   `7.000 – 22.000`   |
| `minyakita`            | Minyak Goreng MinyakKita   | `minyak_gula`    |     `L`     |       `117`        | —                                 | HET `15.700`               |  `11.000 – 28.000`   |
| `minyak-curah`         | Minyak Goreng Curah        | `minyak_gula`    |    `kg`     |        `7`         | `Minyak Goreng Curah`             | —                          |  `10.000 – 30.000`   |
| `minyak-kemasan`       | Minyak Goreng Kemasan      | `minyak_gula`    |     `L`     |         —          | `Minyak Goreng Kemasan Bermerk 1` | —                          |  `13.000 – 35.000`   |
| `gula-pasir-lokal`     | Gula Pasir Lokal           | `minyak_gula`    |    `kg`     |        `18`        | `Gula Pasir Lokal`                | HAP `17.500`               |  `11.000 – 28.000`   |
| `gula-pasir-premium`   | Gula Pasir Kemasan Premium | `minyak_gula`    |    `kg`     |       `115`        | `Gula Pasir Kualitas Premium`     | —                          |  `12.000 – 32.000`   |
| `tepung-terigu`        | Tepung Terigu              | `minyak_gula`    |    `kg`     |        `19`        | —                                 | —                          |   `7.000 – 25.000`   |
| `telur-ayam-ras`       | Telur Ayam Ras             | `protein`        |    `kg`     |        `17`        | `Telur Ayam Ras Segar`            | HET `30.000`               |  `15.000 – 50.000`   |
| `daging-ayam-ras`      | Daging Ayam Ras Segar      | `protein`        |    `kg`     |         —          | `Daging Ayam Ras Segar`           | HAP `36.000–40.000`        |  `20.000 – 65.000`   |
| `ayam-broiler-ekor`    | Ayam Broiler Utuh          | `protein`        |   `ekor`    |        `16`        | —                                 | —                          |  `22.000 – 75.000`   |
| `daging-sapi-murni`    | Daging Sapi Murni          | `protein`        |    `kg`     |        `15`        | `Daging Sapi Kualitas 1`          | —                          |  `80.000 – 220.000`  |
| `daging-sapi-has`      | Daging Sapi Has / Paha     | `protein`        |    `kg`     |        `14`        | `Daging Sapi Kualitas 2`          | —                          |  `80.000 – 220.000`  |
| `ikan-kembung`         | Ikan Kembung               | `protein`        |    `kg`     |       `120`        | —                                 | —                          |  `20.000 – 90.000`   |
| `ikan-lele`            | Ikan Lele                  | `protein`        |    `kg`     |        `30`        | —                                 | —                          |  `15.000 – 55.000`   |
| `ikan-bandeng`         | Ikan Bandeng               | `protein`        |    `kg`     |        `28`        | —                                 | —                          |  `20.000 – 85.000`   |
| `ikan-mas`             | Ikan Mas                   | `protein`        |    `kg`     |        `29`        | —                                 | —                          |  `20.000 – 75.000`   |
| `bawang-merah`         | Bawang Merah               | `bumbu_sayur`    |    `kg`     |        `12`        | `Bawang Merah Ukuran Sedang`      | HAP `36.500–41.500`        |  `12.000 – 120.000`  |
| `bawang-putih`         | Bawang Putih               | `bumbu_sayur`    |    `kg`     |        `13`        | `Bawang Putih Ukuran Sedang`      | HAP `38.000–40.000`        |  `15.000 – 95.000`   |
| `cabai-merah-keriting` | Cabai Merah Keriting       | `bumbu_sayur`    |    `kg`     |        `8`         | `Cabai Merah Keriting`            | HAP `37.000–55.000`        |  `15.000 – 160.000`  |
| `cabai-merah-besar`    | Cabai Merah Besar          | `bumbu_sayur`    |    `kg`     |        `9`         | `Cabai Merah Besar`               | —                          |  `15.000 – 160.000`  |
| `cabai-rawit-merah`    | Cabai Rawit Merah          | `bumbu_sayur`    |    `kg`     |        `10`        | `Cabai Rawit Merah`               | HAP `40.000–57.000`        |  `15.000 – 180.000`  |
| `cabai-rawit-hijau`    | Cabai Rawit Hijau          | `bumbu_sayur`    |    `kg`     |        `11`        | `Cabai Rawit Hijau`               | —                          |  `15.000 – 140.000`  |
| `kentang`              | Kentang Sedang             | `bumbu_sayur`    |    `kg`     |        `21`        | —                                 | —                          |   `8.000 – 40.000`   |
| `tomat-buah`           | Tomat Buah                 | `bumbu_sayur`    |    `kg`     |        `22`        | —                                 | —                          |   `5.000 – 45.000`   |
| `kelapa-kupas`         | Kelapa Kupas               | `bumbu_sayur`    |   `butir`   |        `23`        | —                                 | —                          |   `5.000 – 30.000`   |
| `gas-lpg-3kg`          | Gas Elpiji 3 kg            | `energi_lain`    |  `tabung`   |        `31`        | —                                 | _(HET DKI ~18.000–19.000)_ |  `15.000 – 35.000`   |

> **Unit integrity guard:** IPJ `16` (_Ayam Broiler/Ras_) is reported per **`ekor`**, while PIHPS _Daging Ayam Ras Segar_ is per **`kg`**; IPJ `116` (_Minyak Goreng Kemasan Premium_) is labeled `kg` while PIHPS is `L`. Keeping incompatible units in distinct slugs prevents false comparisons.

---

## 5. PostgreSQL 17 Schema Proposal

New append-only migration in `server/migrations/` following [`docs/BACKEND_CONVENTIONS.md`](../BACKEND_CONVENTIONS.md) (`app.*` schema, UUIDv7 IDs, `bigint` IDR with `> 0` checks, `rumaq_readonly` `SELECT` grants):

```sql
CREATE TABLE app.commodities (
  id                  uuid PRIMARY KEY,
  slug                text NOT NULL UNIQUE,
  display_name_id     text NOT NULL,
  display_name_en     text NOT NULL,
  category_group      text NOT NULL CHECK (category_group IN (
                        'beras', 'minyak_gula', 'bumbu_sayur', 'protein', 'energi_lain'
                      )),
  base_unit           text NOT NULL CHECK (base_unit IN ('kg', 'L', 'ekor', 'butir', 'tabung')),
  het_idr             bigint CHECK (het_idr IS NULL OR het_idr > 0),
  hap_min_idr         bigint CHECK (hap_min_idr IS NULL OR hap_min_idr > 0),
  hap_max_idr         bigint CHECK (hap_max_idr IS NULL OR hap_max_idr > 0),
  regulation_ref      text,
  plausible_min_idr   bigint NOT NULL CHECK (plausible_min_idr > 0),
  plausible_max_idr   bigint NOT NULL CHECK (plausible_max_idr > plausible_min_idr),
  sort_order          integer NOT NULL DEFAULT 100,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.market_benchmarks (
  id                  uuid PRIMARY KEY,
  source_code         text NOT NULL CHECK (source_code IN ('pihps_bi', 'info_pangan_jakarta', 'sp2kp_kemendag')),
  commodity_id        uuid NOT NULL REFERENCES app.commodities(id),
  area_code           text NOT NULL CHECK (area_code IN (
                        'dki-jakarta', 'kota-depok', 'kota-bekasi', 'kota-bogor', 'kota-tangerang', 'nasional'
                      )),
  market_tier         text NOT NULL CHECK (market_tier IN ('market_retail', 'market_wholesale', 'modern_retail')),
  observed_date       date NOT NULL,
  price_idr           bigint NOT NULL CHECK (price_idr > 0),
  prev_price_idr      bigint CHECK (prev_price_idr IS NULL OR prev_price_idr > 0),
  source_raw_min_idr  bigint,
  source_raw_max_idr  bigint,
  sanity_status       text NOT NULL DEFAULT 'accepted' CHECK (sanity_status IN ('accepted', 'quarantined')),
  quarantine_reason   text,
  source_url          text NOT NULL,
  ingested_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_code, commodity_id, area_code, market_tier, observed_date)
);

CREATE INDEX market_benchmarks_lookup_idx
  ON app.market_benchmarks (area_code, market_tier, commodity_id, observed_date DESC)
  WHERE sanity_status = 'accepted';

CREATE TABLE app.commodity_product_links (
  product_id          uuid PRIMARY KEY REFERENCES app.products(id) ON DELETE CASCADE,
  commodity_id        uuid NOT NULL REFERENCES app.commodities(id),
  unit_multiplier     numeric(10, 4) NOT NULL DEFAULT 1.0 CHECK (unit_multiplier > 0),
  match_source        text NOT NULL CHECK (match_source IN ('deterministic_rule', 'admin')),
  created_at          timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON app.commodities, app.market_benchmarks, app.commodity_product_links TO rumaq_readonly;
```

---

## 6. Automated Ingest & Fail-Closed Data-Quality Gates

All fetching executes in **`RumaQ-pipeline`** on a twice-daily VPS schedule (**11:00 WIB** & **16:00 WIB**), posting idempotent batches to loopback **`POST /internal/v1/market-benchmarks/ingest`** using shared Valibot schemas in `server/src/contract/market-benchmarks.ts` (synced via `./scripts/sync-contract.sh <sha>`).

### Automated Sanity Gates (Zero Admin Review)

1. **Freshness Gate:** Reject future dates (`> today_wib`) and reject observations older than `14 days` on routine ingest. Public API serves rows within `observed_date >= today_wib - 7 days` as active; older series are omitted from current summaries rather than silently shown as today's price.
2. **Plausible-Band Gate:** Any observation outside `[plausible_min_idr, plausible_max_idr]` is persisted with `sanity_status = 'quarantined'`, `quarantine_reason = 'out_of_plausible_band'` and excluded from public reads.
3. **Day-over-Day Jump Gate:** Compare against the most recent accepted row for the same `(source_code, commodity_id, area_code, market_tier)` within 14 days. If ratio `> 1.8` or `< 0.55`, quarantine (`abrupt_jump`) unless a second independent source confirms the same direction.
4. **Area Resolution & Bodetabek Fallback Rule (Locked):**
   - **`dki-jakarta`:** Serve `info_pangan_jakarta` + `pihps_bi` (`tier=1` retail & `tier=3` wholesale spread).
   - **`kota-depok`, `kota-bekasi`, `kota-bogor`, `kota-tangerang`:** Serve city-native `pihps_bi` (`tier=1` & `tier=3`) first (`isFallbackArea: false`), and fill the remaining IPJ-exclusive commodities from `dki-jakarta` with `isFallbackArea: true`, `fallbackAreaLabel: "Acuan DKI Jakarta"`.

---

## 7. Public API & UI/UX Plan

### 7.1 Public API (`rumaq_readonly`, ETag-cached)

- **`GET /api/v1/market-benchmarks?area=dki-jakarta`**:
  - Returns `area`, `asOfDate`, and `commodities[]`, each with:
    - `retail`: `{ priceIdr, prevPriceIdr, observedDate, sourceCode, median7dIdr, delta7dPct, isFallbackArea, areaLabel }`
    - `wholesale`: `{ priceIdr, observedDate, retailSpreadPct, delta7dPct } | null`
    - `regulation`: `{ hetIdr, hapMinIdr, hapMaxIdr, regulationRef } | null`
- **Promo / Product Detail Enrichment (`GET /api/v1/products/:id`, `GET /api/v1/offers`):**
  - When `app.commodity_product_links` matches a product, attach optional `marketBenchmark` scaled by `unit_multiplier` so the UI displays a truthful comparison against today's pasar rate & HET.

### 7.2 UI/UX Surfaces (Mockup Review Required Before PR 3)

- **`/pasar` ("Patokan Harga Pasar"):** City selector (`DKI Jakarta · Depok · Bekasi · Bogor · Tangerang`), category tabs, daily fair price + 7-day trend, wholesale leading-indicator callout, HET ceiling bar, and clear `Acuan DKI Jakarta` badge on Bodetabek fallback items.
- **Promo Card & Product Detail Context Pill:** Unit-scaled comparison (_"Patokan Pasar DKI (29 Des): Rp 26.648/kg"_) — strictly separated from brochure `"Termurah"` claims.
- **Shopping List Helper:** Highlights which staples on the user's list are cheaper in current supermarket promos vs. today's pasar benchmark.

---

## 8. Phased Implementation Plan (3 PRs + Next Track)

1. **PR 1 (`RumaQ` — Backend & Contract):** Migration + 28 seeded `app.commodities`, `server/src/contract/market-benchmarks.ts`, `server/src/core/market-benchmarks/` (sanity gates + repo + PG17 tests), `POST /internal/v1/market-benchmarks/ingest`, `GET /api/v1/market-benchmarks`, OpenAPI & client typegen (`./scripts/docs.sh`).
2. **PR 2 (`RumaQ-pipeline` — Live Pasar Adapters):** `./scripts/sync-contract.sh <sha>`, `pihps-bi` + `info-pangan-jakarta` adapters, unit tests on live fixtures (including holiday `"-"` and IPJ min/max typo fixtures), daily timer (`11:00` & `16:00 WIB`), live dry-run & first backfill.
3. **PR 3 (`RumaQ` — Web UI, gated on mockup approval):** `/pasar` route + promo/product-detail `Patokan Pasar` context pill + Playwright E2E + axe WCAG 2.2 AA QA.
4. **Queued Next Track (Separate Epic after Spike 1):**
   - Store expansion in `RumaQ-pipeline`: **Hari-Hari Pasar Swalayan** & **Lotte Grosir / Lotte Mart**.
   - Unit-price normalization (`Rp/100g`, `Rp/100ml`, `Rp/pcs`) + zero-admin automated catalog resolution on top of `server/src/domain/matching.ts`.
   - Receipt OCR remains **deferred**.
