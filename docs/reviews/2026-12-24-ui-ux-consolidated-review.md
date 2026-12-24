# RumaQ UI/UX Review — Consolidated (2026-12-24)

> Status: review only. This file merges four independent reviews of https://rumaq.ahaqqu.com into one deduplicated, prioritized list. No code or live data was changed.

## Sources

| Key   | Review                                                  | Viewports                        | Method                                                 |
| ----- | ------------------------------------------------------- | -------------------------------- | ------------------------------------------------------ |
| **A** | `~/Projects/Notes/rumaq_mobile_ui_ux_review.md`         | Mobile                           | Visual walkthrough of 5 screens                        |
| **B** | `docs/reviews/2026-12-24-ui-ux-review.md` + action plan | 320, 375×667, 390×844, 1440×1000 | Playwright, DOM measurement, axe-core, source, v2 docs |
| **C** | `docs/UX_REVIEW_2026-12-23.md`                          | 360×740, 390×844, 1440×900       | DOM measurement, source, v2 docs, glossary             |
| **D** | Antigravity review, 2026-12-23                          | 390×844, 1440×900                | Browser subagent, DOM measurement, source              |

The four original files were merged here and removed; this file is the single source. Each finding lists the reviews that raised it, e.g. `[A B C D]`. Where reviews gave different priorities, the consolidated priority is set by user impact and how many reviews agree. All reviews were done as a guest; signed-in states, admin, offline and real devices are not covered.

**Priority:** **High** blocks or misleads users on a main screen. **Medium** adds friction or inconsistency. **Low** is polish.

**Summary:** 3 owner decisions · 10 High · 14 Medium · ~20 Low.

---

## 0. Owner decisions

> **Decided 2026-12-24 (owner):**
>
> - **D1 → v2 contract.** Labelled tabs, Profil as the 5th tab, adaptive desktop. `UX_DESIGN_SYSTEM.md` must be updated to match v2.
> - **D1, amended the same day:** Brosur keeps a tab and Favorit becomes a segment inside Belanja. The tabs are **Beranda, Promo, Brosur, Belanja, Profil**.
> - **D2 → Rename the rail to "Diskon terbesar".** It stays discount-sorted, with no popularity claim.
> - **D3 → Deferred.** The owner plans a cheaper and better image-sourcing approach in the pipeline. Leave the card framing as is until then.
> - **D3, interim:** until that plan lands, a card without a packshot shows its brochure evidence tile ([#1006](https://github.com/ahaqqu/RumaQ/issues/1006)). Packshot framing stays as is.

These decide the direction for several findings. Without them, the shell will keep changing back and forth (#844 built the v2 shell, #859 replaced it with the prototype shell).

### D1 — Which shell contract is current? `[B C]`

| Topic         | v2 contract ([v2-design.md](../plan/v2-design.md) §9.2/§10, [phase 3 addendum](../plan/v2-phase3-design-addendum.md)) | Prototype ([UX_DESIGN_SYSTEM.md](../UX_DESIGN_SYSTEM.md) §4) | Live                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------ |
| Nav labels    | Visible                                                                                                               | Icons only                                                   | Icons only               |
| 5th tab       | Profil                                                                                                                | AI assistant                                                 | Brosur                   |
| Desktop       | Adaptive, multi-column                                                                                                | Not specified                                                | Fixed 520px column       |
| Touch targets | 44×44                                                                                                                 | 40px                                                         | Several 32–40px          |
| Home hero     | Count, validity, last check                                                                                           | Savings figure                                               | Count + 3 buttons        |
| Popularity    | Forbidden                                                                                                             | "Promo terpopuler" top 10                                    | "Promo terpopuler" Top 8 |

**Recommendation (B, C):** adopt v2, because it claims precedence and matches WCAG 2.2, then update `UX_DESIGN_SYSTEM.md` so the two docs stop conflicting. Do not ship a mix of both contracts. D suggested two alternatives if Brosur must keep a tab: (a) move Favorit into Belanja as a segment, or (b) add a slim top bar with a profile avatar on every tab.

**Owner decision, amended 2026-12-24:** option (a). Brosur keeps its tab, Favorit becomes a segment inside Belanja, and Profil takes Favorit's slot. With one store there are two live brochures and both personal lists start empty for a guest, so replacing Brosur with Profil would have left two of five tabs empty at first run.

Affects: H2, M9, M13.

### D2 — Is any popularity framing allowed? `[B C]`

v2 §9.2 says Home has "no aggregate savings or popularity", and §2.2 forbids fabricating popularity. The live "Promo terpopuler" rail is actually a discount sort. Affects: H7.

### D3 — Card image framing `[B C A]`

Listing images use a 4:3 frame with `object-cover object-top`, while the source images are square, so the bottom quarter of each packshot is cut off ([OfferTile.tsx](../../web/src/components/OfferTile.tsx#L139)). The options:

- **B:** supply 1.25:1 packshots, or amend the contract to allow `contain`.
- **C:** keep `cover`, as the prototype mandates, and pad packshots to a fixed canvas upstream.
- **A:** add a neutral backing (`#F7F5F2`) so white packaging stays visible.

Any of these works; the current silent crop does not. Affects: H5.

**Interim (owner, 2026-12-24):** 295 of 311 live offers have no product image. Until the image plan lands, those cards show the brochure evidence tile ([#1006](https://github.com/ahaqqu/RumaQ/issues/1006)). Packshot framing stays deferred.

---

## 1. High impact

### H1 — The first screen on Home shows chrome, not deals `[A B C D]`

- **Evidence:** at 390×844 the header (68px), search (48px) and hero (≈258–265px) come first. The first card starts at y≈445 (53% of the screen) and the first price at y≈657. At 375×667 the first price (y=646) sits _behind_ the fixed nav (y=610). The hero's third CTA wraps onto its own row. "247" is the largest type on the page, and the meta line "1 toko aktif · 247 produk dalam promo" repeats the 247 figure. The hero is missing the validity/last-check line that v2 §9.2 requires.
- **Fix:**
  - Compress the hero to one compact summary: count, scope/region, last checked ("Diperiksa 21 Des, 20.29 WIB"), and the date chip.
  - Replace "1 toko aktif" with e.g. "247 promo aktif · Superindo Jabodetabek" (A).
  - Remove the three CTAs (see H2). C suggests at most one contextual CTA, such as "Belanja (2)" or "Favorit (3)", shown only when that list has items.
- **Acceptance:** first card at y ≤ 300 at 390×844, and first price above the nav at 375×667.
- **Source:** [HomePage.tsx:266-304](../../web/src/features/catalog/HomePage.tsx#L266-L304)

### H2 — Navigation: icon-only tabs, duplicate entry points, Profil hard to reach `[A B C D]`

- **Icon-only nav:** the bottom nav has 5 tabs with no visible labels ([AppShell.tsx:156-181](../../web/src/components/AppShell.tsx#L156-L181)). Bookmark/book (Favorit/Brosur) and tag/basket (Promo/Belanja) are easy to confuse, and the active state is only an icon colour change.
- **Duplicates on Home:**
  - Favorit ×3: header tile, hero "Buka Favorit", tab.
  - Brosur ×3: hero "Lihat brosur", "Semua brosur", tab.
  - Promo ×2–3: hero "Lihat semua promo", section "Lihat semua", tab.
  - This breaks the "one trigger per job" rule (UX_DESIGN_SYSTEM #1.7).
- **Profil:** reachable only from the Home header ([AppShell.tsx:34-40](../../web/src/components/AppShell.tsx#L34-L40)); the other four tabs have no path to it. Profil and product detail leave every tab inactive.
- **Watchlist bell** `[A B]`: it opens a "stored on this device" popover, which implies notifications that don't exist. The addendum reserves the bell for future account-only alerts.
- **Fix:**
  - Show 1-word labels, which already exist as `aria-label`, and add an active indicator.
  - D1 as amended: the tabs are Beranda, Promo, Brosur, Belanja, Profil. Profil takes Favorit's slot, Brosur keeps its tab, and Favorit becomes a `Belanja | Favorit` segment inside the Belanja tab.
  - Remove the header bookmark tile and the hero shortcut buttons.
  - Replace the bell with an info/device icon, or remove it.
  - Mark the parent tab active on product detail, campaign pages and `/profile`.
- **Acceptance:** every tab has a visible label, Profil is one tap away from every tab, and each destination has one trigger per screen.

### H3 — Search and date state are lost between screens `[B C]`

- **Evidence:**
  - `/promos?q=chips` shows "Menampilkan 3 dari 3" with an empty search box. `GlobalSearchBar` keeps a local draft and never reads URL `q` ([GlobalSearchBar.tsx:15](../../web/src/components/GlobalSearchBar.tsx#L15), [PromosPage.tsx:172-174](../../web/src/features/catalog/PromosPage.tsx#L172-L174)).
  - Home uses `from/to` while Promos uses `date`, and "Lihat semua promo" links to a bare `/promos`, so the chosen date is dropped.
  - The only sign of an active query is an unlabelled × next to "Pilih tanggal", which reads as "clear date".
- **Fix:**
  - Seed and sync the input from URL `q`.
  - Use one canonical date parameter across Home and Promos, and carry it through links.
  - Show removable active-filter chips (`chips ×`, `23 Des ×`), replacing the ambiguous × and the duplicate "Reset filter".
- **Acceptance:** loading `/promos?q=…` directly shows the query, and the date survives Home → Promos.

### H4 — Search relevance: Indonesian queries fail and substring matches outrank real ones `[C D]`

| Query        | Results | Note                                                                  |
| ------------ | ------- | --------------------------------------------------------------------- |
| `sikat gigi` | 0       | Catalog name is "Toothbrush"                                          |
| `keripik`    | 0       | Catalog names are "Potato Chips", "Snack Tortila Chips"               |
| `beras`      | 5       | #1 is "wortel baby **beras**tagi" (carrots), with a blank/wrong image |
| `minyak`     | 4       | Includes "Minyak Kayu Putih", "Minyak Angin"                          |

- **Fix (backend):**
  - Rank whole-word and prefix matches above substring matches.
  - Add Indonesian synonyms and aliases. A `price_product_aliases` table exists ([canonical-products.ts](../../backend/src/lib/canonical-products.ts)); confirm whether public search uses it.
- **Fix (frontend):** in the no-result state, suggest terms ("Coba: beras, minyak, gula").
- **Acceptance:** "sikat gigi" and "keripik" return results, and "beras" puts rice first.

### H5 — Cards crop and truncate the facts that identify the product `[A B C D]`

- **Evidence (390px, ≈140px text column):**
  - 35 strings are clipped across 20 cards on `/promos` (39 at 360px).
  - The store chip is clipped on 20/20 cards ("Superindo (Jabode…").
  - The name/size line is clipped on ~3 of 4 cards. "Barbecue Sauce · 496 …" sits next to "Barbecue Sauce · 510 …", and the cut part is the only difference between them.
  - The struck-through price clips ("Rp 143.", "Rp 346.…").
  - The image crop is covered in D3.
- **Cause:** brand, name, size and pack share one truncated line ([OfferTile.tsx:164-167](../../web/src/components/OfferTile.tsx#L164-L167)). The full store name is passed through as-is ([truth-formatters.ts:191-203](../../web/src/lib/truth-formatters.ts#L191-L203)).
- **Fix:**
  - Name: `line-clamp-2`.
  - Size/format: on its own line.
  - Store: show the retailer short name ("● Superindo") on tiles. Move the region to the page scope bar, or hide the chip entirely while only one store is enabled. v2 §2.2 says one-store results read "Harga Superindo".
  - Price: let the price row wrap, or show "Hemat Rp X" instead of the struck price.
  - Limit cards to two condition badges (discount/member + expiry) and move quantity-limit and PWP detail to the product page `[B]`. A also suggests overlaying the discount on the image to save a row.
- **Acceptance:** no name or size string is clipped at 360px.

### H6 — "0 hr" is unreadable `[A B C D]`

- **Evidence:** on the last promo day, every card and brochure card shows "0 hr" (`"{{count}} hr"`, [id.json:150](../../web/src/i18n/locales/id.json#L150); [truth-formatters.ts:78-89](../../web/src/lib/truth-formatters.ts#L78-L89)). It reads as "0 hours" or an error; the English build shows "0 d".
- **Fix:** 0 → "Berakhir hari ini" (warning tint), 1 → "Besok", n → "Sisa n hari". English: "Ends today" / "n days left". Optionally hide the badge when more than 7 days remain (D). Apply the same logic to brochure cards.

### H7 — "Promo terpopuler · Top 8" claims a popularity that doesn't exist, and repeats content `[B C]`

- **Evidence:** the rail is the top 8 by discount out of the 12 Home offers, and includes 0% items like Melon ([HomePage.tsx:196-198](../../web/src/features/catalog/HomePage.tsx#L196-L198), [:213-215](../../web/src/features/catalog/HomePage.tsx#L213-L215)). The same offers appear again in "Baru Diverifikasi", so both Kraft sauces show twice. "Top 8" doesn't say top of what.
- **Fix (D2 decided):**
  - Rename the rail to "Diskon terbesar" and drop the static "Top 8".
  - Only include offers with a discount > 0 (no Melon at 0%).
  - Exclude offers already shown in the rail from "Baru diverifikasi", so nothing repeats.
- **Acceptance:** no section claims popularity, no 0%-discount item appears in the rail, and no offer appears twice on Home.

### H8 — Product detail hides the price and the main action below the fold `[C D]`

- **Evidence (390×844):**
  - Price at y≈651. "Tambah ke Belanja" at y 757–801, half under the tab bar.
  - The 1000×1000 image is shown as a 112px thumbnail ([ProductDetailPage.tsx:240](../../web/src/features/catalog/ProductDetailPage.tsx#L240)). The title is squeezed into a 128px column, and ~60% of the hero card is empty.
  - "Bukti produk dari potongan brosur" appears as a button and again as an identical label right below it.
  - Four stacked full-width action buttons.
- **Fix:**
  - Larger image beside brand/name/size, then price + conditions (v2: "conditions beside price"), then the add button. Make the add button sticky above the tab bar.
  - Move the campaign link below the add button, and make "Pantau" an icon button by the title.
  - Merge the two proof buttons, remove the duplicate label, and make "Laporkan kesalahan" a text link.
- **Acceptance:** price and "Tambah ke Belanja" fully visible at scroll 0 on 390×844 and 360×740.

### H9 — Empty states contradict their own screens `[A B C D]`

- **Belanja:** the summary card ("PERKIRAAN TOTAL TERVERIFIKASI / 0 dari 0 selesai / Harga belum tersedia" plus an empty progress bar) comes first and reads like a pricing failure ([ShoppingPage.tsx:664](../../web/src/features/shopping/ShoppingPage.tsx#L664)). The solid 310×48 "Tambah barang" button is the biggest CTA on the page, and the empty message only starts at y≈455.
- **Favorit:** the body says "ketuk Pantau pada promo", but promo cards only have `+`, which adds to Belanja; Pantau exists only on product detail. The title "Belum ada produk dipantau" also ignores the keyword field at the top of the same screen.
- **Fix:**
  - Belanja: hide the summary until there is ≥1 item, and put the empty message, the input and the primary CTA in one card.
  - Favorit: retitle to "Belum ada pantauan". Either change the copy to "Buka promo, pilih produk, lalu Pantau" or add Pantau to cards, and mention the keyword field.
  - Favorit: add 4–5 one-tap staple chips (`+ Beras`, `+ Minyak Goreng`, `+ Telur`…) (A).

### H10 — The date picker offers 31 days when 7 have promos `[C]`

- **Repro:** `/promos` → "Pilih tanggal" → pick 28 Des. Every day is enabled, there is no "today" marker, and the result is "Tidak ada promo cocok untuk "Senin, 28 Des 2026"…", which never states the valid range.
- **Fix:**
  - Mark the days that have promos, ring today, and de-emphasise empty days.
  - Empty-state copy: "Belum ada promo untuk 28 Des. Promo terbaru berlaku 17–23 Des 2026."

---

## 2. Medium impact

### M1 — Controls under 44×44px `[B C D]`

| Control                    | Screen                | Size        | Source                                                                           |
| -------------------------- | --------------------- | ----------- | -------------------------------------------------------------------------------- |
| Search input               | Home, Promos, Favorit | 40px tall   | GlobalSearchBar                                                                  |
| Search submit              | Search bar            | 36×36       | [GlobalSearchBar.tsx:59](../../web/src/components/GlobalSearchBar.tsx#L59)       |
| Clear search ×             | Search bar            | 32×32       | [GlobalSearchBar.tsx:52](../../web/src/components/GlobalSearchBar.tsx#L52)       |
| "Pilih tanggal"            | `/promos`             | 36px        | [PromosPage.tsx:202](../../web/src/features/catalog/PromosPage.tsx#L202)         |
| Sort trigger / option rows | `/promos`             | 36px / 32px | [EspressoSelect.tsx:80,109](../../web/src/components/EspressoSelect.tsx#L80)     |
| Reset ×                    | `/promos`             | 36×36       | [PromosPage.tsx:221](../../web/src/features/catalog/PromosPage.tsx#L221)         |
| Add keyword "+"            | `/watchlist`          | 36×36       | [WatchlistPage.tsx:755](../../web/src/features/watchlist/WatchlistPage.tsx#L755) |
| Info/bell button           | `/watchlist`          | 40×40       | WatchlistPage                                                                    |
| Guest-popover sign-in link | `/watchlist`          | 34px        | source                                                                           |
| Campaign link              | Product detail        | 38.6px      | ProductDetailPage                                                                |

**Already ≥44px:** card `+`, bottom nav (72×56), empty-state CTAs, Belanja controls, brochure viewer.

**Fix:** a 44×44 hit area for every control; the visual size can stay smaller via padding.

### M2 — Text below the 12px floor; promo price too small `[B C]`

- 10px: condition pills ([OfferTile.tsx:184-216](../../web/src/components/OfferTile.tsx#L184-L216)).
- 10.5px: the struck-through price, which is also hidden below 380px.
- 11px: tagline and campaign meta.
- 11.5px: hero CTAs and "Top 8".
- The promo price is 18px at 390px; the card contract asks for 22px.

**Fix:** nothing below 12px, and move the promo price toward 22px. The badge reduction in H5 frees the room.

### M3 — Raw catalog data shows through on cards `[A B C D]`

- Duplicate units: "Melon · 1 kg · kg", "Pear Sweet · 100 g · 100g". Campaign detail shows "Melon 1 kg · kg · Super".
- Brand repeated in the name: "chitato potato chips…", "naturally fresh naturally fresh wortel…".
- Lowercase brands: "ultra milk", "s26".
- Cryptic pack codes: "ikt", "drg", "tpk", "pck"; unnormalised units: "115gr", "500GR".

**Fix:**

- Render time ([OfferTile.tsx:77, 160-167](../../web/src/components/OfferTile.tsx#L160-L167)): title-case brands, strip a leading brand from the name, and drop pack labels that equal the unit or aren't in a known set (Pack, Pouch, Botol, Box, Tepak).
- Pipeline (RumaQ-pipeline): normalise units and packs at ingest.

### M4 — The `+` on cards doesn't say "add to Belanja" `[A B]`

A 44px `+` over the image reads as wishlist or zoom; only its `aria-label` says Belanja, while the product page says "Tambah ke Belanja". There is also confusion between `+` and "Pantau" (see H9).

**Fix:** a basket-plus icon or a visible "Belanja" label, a clear pressed state, and a toast confirmation.

### M5 — Input/form patterns don't match across screens `[A B D]`

- Home, Promos and Favorit use a dark pill (40px input + 36px icon button). Belanja uses a white card (48px input + 48px labelled button).
- The Favorit keyword field copies the global search bar exactly, magnifier icon included, but it _creates a watch_. Its placeholder clips: "Tambah kata kunci (mis. minyak go…".

**Fix:**

- One shared input-bar component, 48px tall, with a 44px button.
- Favorit: a visible "Tambah pantauan" label, a tag/bell icon instead of the magnifier, and a shorter placeholder ("mis. minyak").
- Belanja: see the conflicts section on button size.

### M6 — The Promos filter slab is taller than it needs to be, and there is no category browsing `[A B C]`

- **Filter slab:** 48px search + a 104–118px dark slab with date and sort stacked vertically; the first card is at y=296.
- **Fix:** one compact row with date + sort side by side, or a bottom sheet.
- **Categories:** there are no category chips, even though the `PromosPage` doc comment claims them ([PromosPage.tsx:60-63](../../web/src/features/catalog/PromosPage.tsx#L60-L63)). Add a chip row ("Semua, Sembako, Camilan, Buah & Sayur, Lainnya") once enough offers carry a category. This is a product gap; v2 treats categories as optional.

### M7 — Three different card anatomies, and the brochure cards have layout problems `[A C D]`

- `OfferTile` (Home, Promos) and `OfferCard` (brochure product tab) differ in size (190×319 vs 164×522), image fit, add button ("+" vs "+ Belanja"), illustrative badge and footer. Inside one brochure, store, dates and "Harga tertera di brosur" repeat on every card.
- Home "Brosur Aktif" uses a half-width card ("Katalog Super Hemat —…") that leaves half the row empty, while `/campaigns` uses a clean full-width card ([HomePage.tsx:428-503](../../web/src/features/catalog/HomePage.tsx#L428-L503)).
- `/campaigns` on desktop switches to 2 columns, leaving an empty slot next to the single active brochure and truncating it.
- **Fix:**
  - Use `OfferTile` in the brochure tab, with store/dates/price note shown once in the header.
  - Reuse the full-width `/campaigns` card on Home, and use a single column when only one brochure is active.

### M8 — Two different date pickers for the same job `[C]`

Home and Promos both use `DatePickerModal`, but with a different trigger, title, body, mode (range vs single), presets and apply behaviour.

**Fix:** one picker, in range mode with presets, on both screens. Mechanic-describing body copy is discouraged (prototype §7).

### M9 — Desktop is a 520px phone column `[B C D]`

- At 1440px, 36% of the width is used. The bottom nav spans 1425px with its icons clustered in the middle, `/promos` with 20 items is 3,958px tall, and the rail shows a native scrollbar ([AppShell.tsx:57-61](../../web/src/components/AppShell.tsx#L57-L61)).
- **Fix (after D1):** from `md` up, a ~1100–1200px shell with 3–4 columns, a grid instead of the rail, and top or side navigation. Bottom bar on small screens only.
- **Cheap interim fix:** cap the nav bar at the 520px column width.

### M10 — Profil copy and CTAs `[B C D]`

- "Login dengan AutQ" (primary) and "Lanjut tanpa login" (outline) look like a login wall, although the user is already a guest. The link also navigates to `/promos` instead of dismissing the card.
- "Matikan untuk melihat harga umum" describes a switch, but the control is a Member / Non-member segmented pair.
- On desktop the 2-column layout wraps "Bahasa Indonesia" and "Non-member" onto 2 lines.
- **Fix:** one sign-in choice; "Lanjut tanpa login" dismisses the card or is removed. Change the copy to "Pilih harga yang ditampilkan di kartu produk."

### M11 — The brochure product tab shows page 1 of 15 only `[C]`

"Daftar produk (20)" sits under a header saying "247 penawaran terverifikasi". The other 227 offers are reachable only through the "Brosur asli" tab ([CampaignDetailPage.tsx:84-90](../../web/src/features/catalog/CampaignDetailPage.tsx#L84-L90)).

**Fix:** label the tab "Produk hal. 1/15" and give it a pager.

### M12 — Returning visitors can stay on an old build `[C]`

`registerType: 'prompt'` ([vite.config.ts:25](../../web/vite.config.ts#L25)) keeps the old service worker until the user taps "Muat ulang". A months-old build was observed once.

**Fix:** `autoUpdate`, or accept the waiting worker on cold start.

### M13 — Hydration error and first-load flash `[B D]`

- React #418 (hydration mismatch) on every route.
- Home first renders "**0** promo terverifikasi", then jumps to 247.
- A CSP `script-src 'self'` rule blocks the Cloudflare Insights beacon.
- Guests get `GET /account/me → 401` on every load.

**Fix:** skeleton instead of "0"; fix the SSR mismatch; explicitly allow or remove the beacon; skip `/account/me` when there is no session cookie.

### M14 — Empty-state and CTA consistency `[A B C D]`

- "Lihat semua promo" has a search icon on Favorit but no icon on Belanja; use one button component.
- The Campaigns empty state (`StatePanel`) links "Lihat arsip brosur" back to `/campaigns` itself; pass contextual actions instead.
- Empty search shows both the filter-bar × and a "Reset filter" button. Keep one, and add query suggestions (H4).

---

## 3. Low impact

| ID  | Finding                                                                                                                                                                                         | Sources | Fix                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | Ended brochures stay expanded, each showing "0 produk" / "Gambar tidak tersedia"; the "Promo Koran" thumbnail rendered blank                                                                    | A C D   | Collapse "Berakhir", drop "0 produk", add a failed-image placeholder ([CampaignsPage.tsx:268-274](../../web/src/features/catalog/CampaignsPage.tsx#L268-L274)) |
| L2  | Campaign status repeats as both a group heading and a pill; the active tab label repeats as an `<h2>`; a bare region line duplicates the store chip; in "Brosur asli" the image starts at y≈690 | B C     | Remove duplicates; collapse the header card on tab change; add a swipe hint next to the keyboard hint                                                          |
| L3  | Home `<h1>` is the bare number "247"; search sits outside a landmark (axe)                                                                                                                      | B C     | Descriptive H1 (or sr-only), and wrap search in a landmark ([HomePage.tsx:251-257](../../web/src/features/catalog/HomePage.tsx#L251-L257))                     |
| L4  | Page titles expose UUIDs ("Produk 01a29a4a-…", "Kampanye 01a29272-…"), several tabs are just "RumaQ", and SPA back navigation leaves a stale title                                              | B D     | "Lay's Potato Chips — RumaQ" etc.                                                                                                                              |
| L5  | The "Foto ilustrasi" badge differs between surfaces (1-line pill vs 3-line overlay) and competes with the photo                                                                                 | A B D   | One compact semi-transparent badge everywhere                                                                                                                  |
| L6  | "Penawaran" is used where the glossary says "Promo" (6 strings); the glossary guard only checks "Masuk"                                                                                         | C       | Use "Promo"; extend [glossary.test.ts](../../web/src/i18n/glossary.test.ts)                                                                                    |
| L7  | Back links are hard-coded to `/promos`                                                                                                                                                          | C       | History-aware back, falling back to `/promos` ([ProductDetailPage.tsx:150](../../web/src/features/catalog/ProductDetailPage.tsx#L150))                         |
| L8  | Reset says "Reset filter" when only a query is active; the × sits next to the date chip                                                                                                         | C D     | Label by active filter ("Hapus pencarian"); superseded by H3 chips                                                                                             |
| L9  | No-result scope line hard-codes "Superindo"                                                                                                                                                     | C       | Derive it from `metaQuery` ([PromosPage.tsx:133-136](../../web/src/features/catalog/PromosPage.tsx#L133-L136))                                                 |
| L10 | Default sort "Berakhir paling cepat" ties every offer on the last day, so a 0% Melon comes first                                                                                                | C       | Default to biggest discount (needs an API sort)                                                                                                                |
| L11 | Uppercase eyebrows ("PERKIRAAN TOTAL TERVERIFIKASI", "BUKTI BROSUR")                                                                                                                            | C       | Remove (prototype §7)                                                                                                                                          |
| L12 | English shows "1 active stores"                                                                                                                                                                 | C       | Pluralise                                                                                                                                                      |
| L13 | Belanja per-store counter "0 / 1" wraps                                                                                                                                                         | C       | `whitespace-nowrap`                                                                                                                                            |
| L14 | The brochure viewer may expose 10 hotspots while showing one                                                                                                                                    | C       | Hide off-page hotspots (`hidden`, `tabIndex={-1}`); verify first                                                                                               |
| L15 | Third-party "HematShop" watermark on a packshot (S26)                                                                                                                                           | C       | Reject or crop at ingest (pipeline)                                                                                                                            |
| L16 | Image placeholder keeps the full 128px height (3/5 "beras" results)                                                                                                                             | D       | Shrink the image area or show a category icon when there is no image                                                                                           |
| L17 | Home header tiles use a yellowish tint unlike the white cards; white packaging blends into the card                                                                                             | A       | White tiles with a border; neutral image backing (see D3)                                                                                                      |
| L18 | Favorit empty-state card looks clipped on the right edge                                                                                                                                        | A       | Verify, then fix the container padding (not reproduced by others)                                                                                              |
| L19 | The tagline "Hemat cerdas tiap belanja" (11px) adds header height                                                                                                                               | D       | Drop it after the first visit, or merge it into the hero                                                                                                       |
| L20 | Desktop rail shows a native scrollbar                                                                                                                                                           | C       | Hide the scrollbar, keep scrolling (goes away with M9)                                                                                                         |

---

## 4. Where the reviews disagree

| Topic                         | Positions                                                                                                                          | Consolidated call                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Belanja add button            | A: compact `+` icon, more room to type · D: keep the labelled 48px button everywhere                                               | Shared 48px bar (M5). The button can be icon-only 44px **if** the field has a visible label |
| Page H1 vs tab names          | D: rename "Favorit & Pantauan" → "Favorit" and "Kampanye & Brosur" → "Brosur" · C: the glossary makes the current titles canonical | **Keep the glossary titles**; tab labels (H2) are enough. Drop D's rename                   |
| Hero CTA                      | D: none · B: at most one primary · C: one contextual CTA based on list state                                                       | C's contextual CTA, or none; never the 3 static ones                                        |
| Card image                    | B: change ratio or allow `contain` · C: pad upstream, keep `cover` · A: neutral backing                                            | **D3 deferred:** the owner's pipeline image-sourcing plan supersedes all three              |
| Rail ranking                  | B: rename to "Diskon terbesar" if discount-sorted · C: split into endingSoon / newlyApproved                                       | **D2 decided:** rename to "Diskon terbesar" (B)                                             |
| Desktop priority              | B: High · C: Medium · D: Low                                                                                                       | Medium; blocked on D1                                                                       |
| Date picker / brochure paging | C only                                                                                                                             | Kept at the reviewer's priority; verify before scheduling                                   |

---

## 5. What already works (keep it)

- **Visual identity:** the espresso/berry/gold palette, Fraunces headings and the Qila mascot feel specific to RumaQ and editorial `[A B]`.
- **Honest request states:** loading, empty, no-result, offline, 429 and 5xx are distinct in `StatePanel` `[B]`.
- **Trust copy** is visible: "Harga tertera di brosur", "Foto ilustrasi", "Terakhir diperiksa", "Berlaku" `[B]`.
- **No overflow at 320px**; the card `+`, nav items and empty-state CTAs meet 44px `[B C]`.
- **Terminology** mostly matches [GLOSSARY.md](../GLOSSARY.md) (Produk, Favorit & Pantauan, Daftar Belanja, Login) `[C]`.

---

## 6. Suggested order

1. **Decisions done:** D1 = v2 (amended: Brosur keeps a tab, Favorit inside Belanja), D2 = "Diskon terbesar", D3 deferred to the pipeline image plan with the brochure tile as the interim card image ([#1006](https://github.com/ahaqqu/RumaQ/issues/1006)). Next: update `UX_DESIGN_SYSTEM.md` to match v2 (nav, desktop, 44px targets, no popularity) so agents stop being pulled back to the prototype.
2. **Small frontend PRs:** H6 "0 hr" copy · H3 URL-backed search/date · M1 touch targets + M5 shared input bar · H5 card layout + M2 type floor + M3 render-time cleanup · H1 hero compaction with the H2 duplicate removal · H9 empty states.
3. **After D1/D2:** H2 labelled nav, Favorit segment + Profil · H7 Home sections · H8 product detail layout · M7 card unification · M9 adaptive desktop (own PR) · H10/M8 date picker.
4. **Backend / pipeline / config:** H4 search ranking + synonyms · M3 ingest normalisation + L15 watermarks (RumaQ-pipeline) · L10 discount sort · M12 PWA `autoUpdate` · M13 hydration/CSP/401.

Parent issue: [#758](https://github.com/ahaqqu/RumaQ/issues/758) (v2 program). The High findings are tracked in #996–#1005. Medium and Low findings have no issues yet.
