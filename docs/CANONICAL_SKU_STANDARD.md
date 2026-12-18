# Canonical SKU Naming & Splitting Standard

> Binding reference for the post-OCR Canonicalizer LLM (`sku-canonicalize-v1`), server-side validation/re-matching (`server/src/domain/matching.ts`), and `/admin/review` human reviewers.

## 1. Public UI Display Contract & Non-Duplication Rule

The shopper-facing UI (`web/src/components/OfferCard.tsx`, `web/src/components/OfferTile.tsx`, `web/src/features/catalog/ProductDetailPage.tsx`) composes product identity directly from structured `app.products` fields:

- **Title:** `${brand ? `${brand} ` : ''}${name}` (`brand` rendered first, followed by `name`)
- **Descriptor line:** `[sizeLabel, packLabel, variant].filter(Boolean).join(' · ')` (`OfferTile` renders `[sizeLabel, packLabel]`)

Because fields are concatenated directly in the UI, **no field may duplicate information owned by another field**:

- `name` MUST NOT repeat `brand`, numeric size/weight/volume/count (`500g`, `2L`, `52's`), packaging container (`Pouch`, `Botol`, `PCH`, `BTL`), promo boilerplate (`Harga Spesial`, `Promo`, `Semua Varian`, `Jenis Tertentu`, `*Selected Items`), or price text.
- `variant` MUST NOT repeat numeric size/count (`52 pcs`) or packaging (`Bag`).
- `brand` MUST NOT hold retailer/store names (`Super Indo`) unless it is a genuine private-label brand (e.g., `365`).

---

## 2. Normalized Fields & Mapping to `app.products`

| Field       | Wire Type / `app.products` Column                              | Standard & Formatting Rules                                                                                                                                                                                                                                                                                                              | Examples                                                                                                                              |
| ----------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `brand`     | `string \| null` (`brand`, indexed via `normalized_brand`)     | Official manufacturer/brand casing in Title/Official Case (`MamyPoko`, `Indomie`, `Bango`, `Ultra Milk`, `So Klin`, `SunCo`, `3M`, `SGM`). Set `null` **only** for genuinely unbranded fresh produce, fresh meat/fish, or generic commodities (`Ayam Broiler`, `Bawang Merah`, `Daging Sapi Rendang`). Never include OCR noise or typos. | `"MamyPoko"`, `"Indomie"`, `"Ultra Milk"`, `null`                                                                                     |
| `name`      | `string` (`name`, indexed via `normalized_name`)               | Clean **Product Line + Product Type ONLY** in Title Case (non-empty trimmed string). Expand attested Indonesian retail abbreviations (`Krp` → `Kerupuk`, `Shp` → `Shampoo`, `PG` → `Pasta Gigi`, `Mny Grg` → `Minyak Goreng`). Keep official product sub-lines (`Pants Boy & Girl`, `Mi Goreng`, `Kecap Manis`, `Susu UHT Full Cream`).  | `"Pants Boy & Girl"`, `"Mi Goreng"`, `"Minyak Goreng"`, `"Susu UHT"`, `"Daging Sapi Rendang"`                                         |
| `variant`   | `string \| null` (`variant`)                                   | Flavor, scent, diaper/clothing size tier, shade, or sub-variant in Title Case (`"L"`, `"XL"`, `"XXL"`, `"Original"`, `"Ayam Bawang"`, `"Matcha Blossom"`, `"Stroberi"`, `"Non Perfume"`, `"Semua Varian"`). `null` when the product has no variant distinction.                                                                          | `"L"`, `"Original"`, `"Stroberi"`, `"Semua Varian"`, `null`                                                                           |
| `sizeValue` | `number \| null` (`size_value`, `> 0`)                         | Numeric quantity **per single unit/pack** in canonical base unit (`g`, `ml`, or `pcs`). Convert `kg` → `g` (`× 1000`) and `L`/`liter`/`ltr` → `ml` (`× 1000`). Must be paired with `sizeUnit` (both non-null or both null). Set `null` only for loose/per-100g/variable-weight fresh produce without a fixed package size.               | `52`, `2000`, `250`, `85`, `null`                                                                                                     |
| `sizeUnit`  | `'g' \| 'ml' \| 'pcs' \| null` (`size_unit`)                   | Closed 3-value base unit enum (`'g' \| 'ml' \| 'pcs'`). Must be non-null iff `sizeValue` is non-null.                                                                                                                                                                                                                                    | `"pcs"`, `"ml"`, `"g"`, `null`                                                                                                        |
| `packCount` | `integer >= 1` (`pack_count`, default `1`)                     | Multipack multiplier (`6 × 200 ml` → `sizeValue: 200, sizeUnit: 'ml', packCount: 6`; single pack → `packCount: 1`). Never fold `packCount` into `sizeValue`.                                                                                                                                                                             | `1`, `5`, `6`, `24`                                                                                                                   |
| `sizeLabel` | `string \| null` (`size_label`, **deterministically derived**) | Derived deterministically from `(sizeValue, sizeUnit, packCount)` via `formatCanonicalSizeLabel` in `server/src/domain/matching.ts` (never free-form LLM prose).                                                                                                                                                                         | `"52 pcs"`, `"2 L"`, `"540 g"`, `"6 × 200 ml"`, `"1.5 L"`                                                                             |
| `packLabel` | `CanonicalPackLabel \| null` (`pack_label`)                    | Closed 12-value Title-Case enum (see §4). `null` for loose/unpackaged items (e.g., loose fruit or vegetables).                                                                                                                                                                                                                           | `"Bag"`, `"Pouch"`, `"Botol"`, `"Box"`, `"Kaleng"`, `"Pack"`, `"Sachet"`, `"Cup"`, `"Tub"`, `"Toples"`, `"Karton"`, `"Tepak"`, `null` |
| `form`      | `string \| null` (`form`)                                      | Optional physical/product form in Title-Case Indonesian/standard retail terms when identity-bearing (e.g., `"Celana"` vs `"Perekat"` for diapers; `"Cair"` vs `"Bubuk"` vs `"Gel"` for detergents; `"Fillet"` vs `"Utuh"` vs `"Iris"` for meat/fish; `"Batang"` vs `"Cair"` for soap). `null` when redundant/unneeded.                   | `"Celana"`, `"Cair"`, `"Bubuk"`, `"Fillet"`, `null`                                                                                   |

---

## 3. Deterministic `sizeLabel` Derivation

`sizeLabel` is always computed deterministically from `(sizeValue, sizeUnit, packCount)` using `formatCanonicalSizeLabel(sizeValue, sizeUnit, packCount)`:

1. If `sizeValue === null` or `sizeUnit === null` (or invalid): return `null`.
2. Format per-pack display (`perPackDisplay`):
   - `sizeUnit === 'g'`: if `sizeValue < 1000` → `"{v} g"`; if `sizeValue >= 1000` → `"{v / 1000} kg"`.
   - `sizeUnit === 'ml'`: if `sizeValue < 1000` → `"{v} ml"`; if `sizeValue >= 1000` → `"{v / 1000} L"`.
   - `sizeUnit === 'pcs'`: `"{v} pcs"`.
3. Numbers are integer-clean with up to 6 decimal places and no trailing zeros (e.g., `2 L`, not `2.00 L`; `1.5 L`, not `1500 ml`; `1.25 kg`, not `1.250 kg`).
4. If `packCount > 1`: return `"{packCount} × {perPackDisplay}"` (using the Unicode multiplication sign `×`). Otherwise return `perPackDisplay`.

---

## 4. Closed `packLabel` Enum & Domain Gate Alignment

`packLabel` is restricted to the closed 12-value Title-Case enum:

```
Bag | Pouch | Botol | Box | Kaleng | Pack | Sachet | Cup | Tub | Toples | Karton | Tepak
```

Every `packLabel` maps onto `PACKAGING_CLASSES` in `server/src/domain/matching.ts` for hard-blocking gate `B4_FORM_OR_PACK_CONFLICT`:

| Canonical `packLabel` | Raw Brochure Aliases Folded by Canonicalizer                                                       | `PACKAGING_CLASSES` Class (B4 Gate)      |
| --------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `Bag`                 | `BAG`, `Kantung`, `Kantong`                                                                        | `bag`                                    |
| `Pouch`               | `PCH`, `Pouch`, `Refill Pouch`                                                                     | `pouch`                                  |
| `Botol`               | `BTL`, `Botol`, `Bottle`                                                                           | `bottle`                                 |
| `Box`                 | `BOX`, `Kotak`, `Dus` (consumer box)                                                               | `carton`                                 |
| `Karton`              | `KTN`, `Karton`, `CTN`, `Carton`, `Case` (wholesale carton)                                        | `carton` (also triggers carton B3 check) |
| `Kaleng`              | `KLG` (when context = can, e.g., sardines/milk/spray; **never** when `kg`), `Kaleng`, `Can`, `Tin` | `can`                                    |
| `Pack`                | `PCK`, `Pack`, `BKS`, `Bungkus`                                                                    | `bag`                                    |
| `Sachet`              | `Sachet`, `SCT`, `Renceng` (with `packCount`)                                                      | `sachet`                                 |
| `Cup`                 | `Cup`, `Gelas` (instant noodles/yogurt)                                                            | `cup`                                    |
| `Tub`                 | `Tub`, `Ember` (ice cream/margarine)                                                               | `tub`                                    |
| `Toples`              | `Toples`, `Jar`                                                                                    | `jar`                                    |
| `Tepak`               | `TPK`, `TP`, `Tetra Pak`                                                                           | `tetrapak`                               |

### Compatibility Note for `form` (`FORM_CLASSES`)

`app.products.form` stores clean Title-Case display terms (e.g., `"Celana"`, `"Perekat"`, `"Cair"`, `"Bubuk"`). `evaluateHardBlockingGates()` in `server/src/domain/matching.ts` normalizes both sides through `normalizeForm()` (which lowercases and maps Indonesian/English equivalents such as `celana → pants`, `perekat → tape`, `cair → liquid`, `bubuk → powder`) before evaluating `B4_FORM_OR_PACK_CONFLICT`, and `core/matching/service.ts` calls `normalizeForm()` consistently on both alias lookup and insert.

---

## 5. Concrete-SKU Splitting vs. Single Flavor-Family Rules

RumaQ models **concrete trackable SKUs** so multi-source price feeds (brochures, receipts, web, in-store) join onto the exact same `app.products.id`.

### Rule S1 — Mandatory Split into Concrete SKUs (`isMultiSizeBundle: true`, `suggestedSplitSkus.length >= 2`)

A brochure tile **MUST** be flagged for splitting into `N` separate concrete SKUs whenever **any** of the following hold:

1. **Multiple distinct numeric sizes or counts** appear on one tile — even when they share the same promo price:
   - _Diapers example:_ `"MAMY POKO DIAPERS BABY PANTS BOY & GIRL BAG L52'S, XL46'S, XXL38'S"` at `Rp 129.900` → **3 concrete SKUs**, each at `shelfPriceIdr: 129900`:
     - SKU 1: `brand: "MamyPoko"`, `name: "Pants Boy & Girl"`, `variant: "L"`, `sizeValue: 52`, `sizeUnit: "pcs"`, `packCount: 1`, `packLabel: "Bag"`, `form: "Celana"`
     - SKU 2: `brand: "MamyPoko"`, `name: "Pants Boy & Girl"`, `variant: "XL"`, `sizeValue: 46`, `sizeUnit: "pcs"`, `packCount: 1`, `packLabel: "Bag"`, `form: "Celana"`
     - SKU 3: `brand: "MamyPoko"`, `name: "Pants Boy & Girl"`, `variant: "XXL"`, `sizeValue: 38`, `sizeUnit: "pcs"`, `packCount: 1`, `packLabel: "Bag"`, `form: "Celana"`
   - _Different weights per variant:_ `"INDOMIE MI GORENG 85G / SOTO 70G"` → **2 concrete SKUs** (`85 g` vs `70 g`).
   - _Packaging / volume bundle:_ `"BANGO KECAP MANIS PCH 520ML & BTL 275ML"` → **2 concrete SKUs**.
2. **Multiple distinct products or sub-lines** bundled on a single tile (e.g., `"SUNLIGHT 650ML + RINSO 770G"` priced separately, or two tiers with `"Rp 15.900 / Rp 24.900"`).
3. **`Harga Mulai` / tiered-price tiles:**
   - When the brochure explicitly prints per-size prices on the tile, populate each suggested SKU's respective `shelfPriceIdr` / `memberPriceIdr`.
   - When only a `"Mulai Rp X"` floor price is printed without individual SKU prices, set `suggestedSplitSkus: []` and preserve `quarantined` (`harga_mulai_unresolved_variant`) so the reviewer rejects or edits manually — **never invent prices**.

### Rule S2 — Single Same-Size Flavor-Family Rule (`isMultiSizeBundle: false`, `suggestedSplitSkus: []`)

A single family product (`variant: "Semua Varian"`, or the listed flavor pair when only 2 flavors are listed) is **permitted ONLY when ALL FOUR conditions hold simultaneously**:

1. Same `brand`, same product line (`name`), same `packLabel`, and same `form`.
2. **Exact same numeric `(sizeValue, sizeUnit, packCount)`** across every variant covered by the tile.
3. **Exact same promo price** (same shelf and/or member price) across all variants.
4. The brochure explicitly frames it as an assortment (`"Semua Varian"`, `"All Variants"`, `"Rasa Tertentu"`, or a flavor list like `"Cokelat / Stroberi / Vanila 250 ml"`).

- _Allowed:_ `"ULTRA MILK SUSU UHT 250ML ALL VARIANTS"` at `Rp 6.500` → single SKU: `brand: "Ultra Milk"`, `name: "Susu UHT"`, `variant: "Semua Varian"`, `sizeValue: 250`, `sizeUnit: "ml"`, `packCount: 1`, `sizeLabel: "250 ml"`, `packLabel: "Tepak"`, `form: null`.
- _Allowed:_ `"CIMORY YOGURT SQUEEZE 120G (ORIGINAL, STROBERI, BLUEBERRY)"` at `Rp 8.900` → single SKU with `variant: "Semua Varian"`, `sizeValue: 120`, `sizeUnit: "g"`, `packCount: 1`, `sizeLabel: "120 g"`, `packLabel: "Pouch"`, `form: null`.
- _Forbidden:_ `"ULTRA MILK 200ML / 250ML ALL VARIANTS"` → **MUST split** into `200 ml` and `250 ml` SKUs per Rule S1.

### Rule S3 — Do-Not-Guess Guard

- Never fabricate a size, count, brand, packaging, or price that is not evidenced by the OCR text.
- If a tile lists sizes like `M, L, XL` without printed piece counts (e.g., `"MamyPoko Pants M/L/XL"` with no `52's/46's`), set `sizeValue: null`, `sizeUnit: null`, `sizeLabel: null`, `isMultiSizeBundle: true`, and still emit `suggestedSplitSkus` per variant (`M`, `L`, `XL`) with `sizeValue: null`, `sizeUnit: null`, and set `notes: "missing_counts_verify_brochure"` on the parent draft so it routes to human verification.
