# RumaQ UX & Design System Guide (Agent-First Spec)

> **Audience**: AI coding/design agents and human reviewers building RumaQ UI.
> **Purpose**: Single source of truth for UX philosophy, visual tokens, information architecture, component contracts, copywriting, iconography, and AI mascot behavior. Follow these rules on every frontend PR unless the owner explicitly approves a deviation.
> **Precedence (owner decision D1, 2026-12-24)**: [v2-design.md](plan/v2-design.md) §2, §9, §10 and [v2-phase3-design-addendum.md](plan/v2-phase3-design-addendum.md) override this guide wherever they differ — five labelled destinations (Beranda, Promo, Brosur, Belanja, Profil: Brosur keeps a tab and Favorit is a segment inside Belanja, per the owner decision of 2026-12-24 in §4.2), adaptive desktop, 44×44 targets, a 12px type floor, and no popularity framing. This guide keeps the palette, typography, logo, card craft, and copy voice. See [the consolidated UI/UX review](reviews/2026-12-24-ui-ux-consolidated-review.md).
> **Reference Prototype** (visual reference only, not a layout contract): [`frontend/public/prototypes/v3/v1-editorial-hangat.html`](../frontend/public/prototypes/v3/v1-editorial-hangat.html) · **Logo**: [`frontend/public/prototypes/v3/logo-rumaq-v3.svg`](../frontend/public/prototypes/v3/logo-rumaq-v3.svg).

---

## 1. Product Philosophy & Core Principles

RumaQ is **not an online store** (no checkout, no cart payment). RumaQ reads official supermarket promo brochures behind the scenes (scrape + OCR + parsing) and turns them into a calm, trustworthy **price-comparison & shopping-plan companion** for Indonesian households and Gen-Z/millennial shoppers.

### Non-Negotiable UX Invariants

1. **Answers in 3 seconds, zero fluff**: Never waste above-the-fold space with generic greetings (`"Selamat pagi 👋"`) or redundant marketing banners. Lead immediately with **Search → verified summary (count, scope, last check) → Deals**. No aggregate savings figure.
2. **Comparison is the moat**: Every product surface exists to answer _"di mana paling murah, hemat berapa, dan sampai kapan?"_.
3. **Brand (Merk) before generic category**: Indonesian shoppers hunt by brand (`Sania`, `Rinso Molto`, `Raja Platinum`, `Indomie`, `Lifebuoy`). Brand MUST be the largest, boldest text in product cards and detail titles.
4. **Numbers first, currency symbol second**: Always render `"Rp"` smaller (`0.58em`, softer weight/opacity) with `font-variant-numeric: tabular-nums` so eyes lock instantly onto the digits (`64.900`).
5. **Supermarket ≠ kitchen-only**: Supermarkets sell household, bath, laundry, baby, and snack products too. NEVER use `"kebutuhan dapur"` for general promo counts or app-wide copy — use `"barang harian"`, `"kebutuhan harian"`, or `"promo pilihan"`.
6. **Zero account friction**: Useful immediately without login (local preferences + watchlist + checklist). Personalization enhances the feed progressively.
7. **One trigger per job**: Never place two controls on the same screen that perform the identical action (e.g., do not show both `"Ubah hari"` and `"Jadwal belanja"` on Home).
8. **Touch-first & accessible**: Minimum hit target `44×44px` (visual size may be smaller via padding), `12px` strict text floor, `16px` mobile inputs, never hide destructive actions behind `:hover`.

---

## 2. Brand Identity & Logo Rules

- **Wordmark**: `RumaQ` in **Fraunces** (Bold `700`, tight tracking `-0.6px`). The app lockup is the logo mark + wordmark only — no tagline under it (owner decision 2026-12-26, #1090).
- **Logo Mark**: Unified **House + Letter Q / Magnifying Glass** continuous rounded stroke in Berry-Magenta gradient (`#D4145A → #A80A47`) enclosing an optically centered **4-point Golden Sparkle** (`#FBB924 → #EE960B`).
- **Transparency Rule (CRITICAL)**:
  - In-app and web header logos MUST use a **transparent background** ([`logo-rumaq-v3.svg`](../frontend/public/prototypes/v3/logo-rumaq-v3.svg)) so the mark floats cleanly on `#FAF6F0`, `#FFFFFF`, or dark surfaces without a mismatched square box.
  - Only wrap the logo inside a solid squircle container (`#FAF6F0` or `#211C19`) for OS app icons (PWA manifest / Apple Touch Icon / store badges).
  - **Scoped exception (A1 wave 1, #1161, owner-selected mockup [`docs/design/a1-roast-ember-home.html`](design/a1-roast-ember-home.html)):** the Home A1 top bar wraps the same transparent mark in a `40×40` porcelain `.a1-brand-tile` with a gold ring (see §4.1); the logo still never sits inside cards, and still-light headers keep the bare transparent mark until waves 2–4.
- **Do NOT** place the app logo as decorative filler inside content cards (such as the Home summary card).

---

## 3. Theme & Design Tokens (v1 Editorial Hangat)

> **A1 “Roast & Ember” rollout (owner decision 2026-12-26, #1160/#1161)** — the public app is moving to the A1 espresso/berry/gold theme in waves: **wave 1** ships the reusable tokens (§3.5), the shared shell, and the Home rebuild; **waves 2–4** restyle the remaining public tabs and finalize this guide. `/admin` and `/admin/review` stay on the v1 light theme. The v1 light tokens in §3.1 remain the live tokens for still-light pages until their wave. Where later sections still describe v1 Home geometry or light-only card styling, the wave-1 A1 notes in §3.5, §4.3, and §5.1 take precedence.

Warm porcelain surfaces with deep espresso contrast anchors. **Berry-Magenta** and **Golden Amber** are high-signal jewel accents — NEVER flood whole screens in hot pink.

### 3.1 Color Tokens

| Token            | Hex       | Semantic Role                  | Usage Rules                                                              |
| ---------------- | --------- | ------------------------------ | ------------------------------------------------------------------------ |
| `--bg`           | `#FAF6F0` | App canvas (Warm Porcelain)    | Default page & bottom-sheet background                                   |
| `--surface`      | `#FFFFFF` | Primary card surface           | Product cards, brochure cards, watch banner, list rows                   |
| `--surface-2`    | `#F3ECE2` | Inset / muted surface          | Image fallbacks, checked checklist rows, segmented tracks                |
| `--dark`         | `#211C19` | Primary dark anchor (Espresso) | Search bar, Home summary card, Shopping List summary, primary dark pills |
| `--dark-2`       | `#332B26` | Elevated dark surface          | Hover/secondary surfaces on dark anchors                                 |
| `--ink`          | `#211C19` | Primary text                   | Headings, brand names, active store names                                |
| `--ink-2`        | `#62564D` | Secondary text                 | Subtitles, units, helper descriptions (WCAG AA on `#FAF6F0` & `#FFFFFF`) |
| `--ink-3`        | `#9A8C80` | Tertiary / strikethrough       | Old normal prices (`<s>`), inactive tab icons, timestamps                |
| `--line`         | `#EBE2D6` | Default border                 | Card borders, list dividers, nav top hairline                            |
| `--line-2`       | `#DFD3C3` | Strong border                  | Interactive inputs, secondary button outlines                            |
| `--berry`        | `#C20E56` | Brand primary accent           | Primary CTAs, active nav indicator, active badges, promo highlight pill  |
| `--berry-hi`     | `#D81661` | Brand gradient start           | Logo stroke & primary icon tile gradients                                |
| `--berry-deep`   | `#980942` | High-contrast brand ink        | Promo prices, inline links, active labels on soft tints                  |
| `--berry-soft`   | `#FCE7F0` | Soft brand tint                | Subtle badges, delete hover tint, notification icon tile                 |
| `--gold`         | `#F5A617` | Sparkle & discount accent      | Discount badge (`-29%`), calendar today ring, AI sparkle, highlight pill |
| `--gold-soft`    | `#FEF3D4` | Soft gold tint                 | Validity icon tile, avatar surface, watched pill active state            |
| `--gold-ink`     | `#7A4E04` | Text on soft gold              | Accessible label text over `--gold-soft`                                 |
| `--emerald`      | `#0F8A5F` | Verified savings / completion  | Checked ticks, `"Hemat"` badges, full progress bar                       |
| `--emerald-soft` | `#E7F7F0` | Soft savings tint              | `"Termurah"` pill, best-price callout box, WhatsApp share button         |
| `--emerald-ink`  | `#0B6344` | Text on soft emerald           | Accessible text over `--emerald-soft`                                    |

### 3.2 Forbidden Color Patterns

- **NEVER** put multi-stop rainbow/pastel gradients (e.g., yellow-to-pink banners) on secondary cards — keep cards on `--surface` (`#FFFFFF`) or `--dark` (`#211C19`) and express emphasis with a crisp `--berry` or `--gold` accent badge/border.
- **NEVER** use saturated `--berry` as a full-screen background or Hero Card background; reserve `--dark` (`#211C19`) for high-contrast hero containers so `--berry` and `--gold` pills pop cleanly.
- **NEVER** mix leftover teal/cyan tokens from legacy v2 drafts (`#BDE8DD`, `#2A9D8F`).

### 3.3 Typography

| Role                           | Font Family         | Size / Weight / Tracking     | Notes                                       |
| ------------------------------ | ------------------- | ---------------------------- | ------------------------------------------- |
| Wordmark                       | `Fraunces`          | `23px` / `700` / `-0.6px`    | Header brand lockup                         |
| Page Title (`h1`)              | `Fraunces`          | `24–26px` / `700` / `-0.5px` | Tab view titles                             |
| Section Heading (`h2`)         | `Fraunces`          | `19px` / `700` / `-0.3px`    | Home sections, sheet headings               |
| Hero Summary Figure            | `Fraunces`          | `34–36px` / `700` / `-1px`   | Verified promo count; `.num` digits         |
| Card Title (`Brand + Product`) | `Plus Jakarta Sans` | `15.5px` / `800` / `-0.3px`  | Primary focus on product cards; brand first |
| Card Promo Price               | `Plus Jakarta Sans` | `22px` / `800` / `-0.6px`    | `--berry-deep`, `.num`, `.rp` at `0.58em`   |
| Body / Descriptor              | `Plus Jakarta Sans` | `12–13.5px` / `500–600`      | Product type + unit, helper text            |
| Micro Badge / Pill             | `Plus Jakarta Sans` | `12px` / `700–800`           | Never smaller than `12px`                   |

> **A1 wave 1 typography (#1161):** Home wordmark is `24px` Fraunces bold, section `h2` is `clamp(17px, 4.8vw, 20px)` Fraunces bold on cream, offer card title stays `15.5px` / `800`, and promo price stays `22px` / `800` via `PriceDisplay` (`.rp` at `max(12px, 0.58em)`). Everything keeps the `12px` floor.

### 3.4 Shape, Spacing & Elevation

- **Screen horizontal padding**: `18px` (`16px` minimum on narrow viewports).
- **Radii**: Hero & bottom sheet `24–28px`, Product/Brochure cards `20–22px`, List rows & inputs `16–18px`, Icon tiles & action buttons `11–14px`, Pills `999px`.
- **Elevation**: Subtle warm-espresso shadows (`rgba(33, 28, 25, 0.05–0.18)`), never harsh pure black drop shadows.

### 3.5 A1 “Roast & Ember” Theme Tokens (wave 1, #1160/#1161)

Visual source of truth for Home: [`docs/design/a1-roast-ember-home.html`](design/a1-roast-ember-home.html) (approved owner mockup, copied verbatim). Tokens live in `web/src/styles/tokens.css` as explicit `--a1-*` semantic tokens layered over the v1 `:root` palette (the v1 light tokens stay untouched for still-light pages and `/admin*`), mapped into Tailwind via `@theme` (`--color-a1-*`) in `web/src/styles.css`. Surface classes (`.a1-*`) are also in `web/src/styles.css` inside `@layer components`, so waves 2–4 reuse one source and Tailwind utilities can override per-instance classes; focus rules stay in the deliberate scheme documented below.

| Token(s)                                                                                                            | Value                                                                                          | Role                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `--a1-page`, `--a1-page-glow`                                                                                       | `#100D0B` + gold/berry page glow                                                               | Desktop outer stage around the 520px column                                                     |
| `--a1-canvas`, `--a1-canvas-gradient`                                                                               | `#1A1513` + `#1C1714→#171310→#15110F` with subtle berry/gold radial glows                      | App canvas inside the column (Home now; waves 2–4 later)                                        |
| `--a1-search`, `--a1-searchwrap-gradient`                                                                           | `#2B2421` pill with `rgba(245,166,23,.34)` border; sticky wrap gradient                        | Gold-edged search pill + Home sticky search backdrop                                            |
| `--a1-hero-gradient`, `--a1-hero-line`, `--a1-hero-glow`, `--a1-shadow-hero`                                        | `#40242B→#2B1E1D→#1D1715→#15110F`; `rgba(245,166,23,.38)` border; top-right gold glow + shadow | Home summary hero                                                                               |
| `--a1-card-gradient`, `--a1-card-bottom`, `--a1-gold-line-mid/hot`, `--a1-shadow-card(-hover)`, `--a1-shadow-panel` | `#FFFCF7→#FAF2E5`; gold hairline `.42` → `.9` on hover                                         | Porcelain offer cards/panels (`.a1-card`, `.a1-panel`) and Home brochure cards (`.a1-brochure`) |
| `--a1-media-gold`, `--a1-media-berry`                                                                               | `#FEF3D4/#F7E3B9/#EFD097`; `#FFF3F7/#FCE7F0/#F4CFDF`                                           | Card media gradients behind packshots/fallbacks                                                 |
| `--a1-gold-line-soft`                                                                                               | `rgba(245,166,23,.34)`                                                                         | Search pill gold hairline (`.a1-search`)                                                        |
| `--a1-berry-cta`, `--a1-berry-active`, `--a1-shadow-cta`, `--a1-shadow-active-cell`                                 | `#D81661→#B90D52` CTA; `#D81661→#B10C4E` active nav cell                                       | Hero contextual CTA, pressed add button, active bottom-nav cell                                 |
| `--a1-gold-button`, `--a1-gold-pill`, `.a1-badge`, `--a1-shadow-button/gold-pill/badge`                             | `#FFC53F/#F5A617` (button `#FFC43D→#F5A617`), espresso ink `#211C19`                           | Submit button, discount/section chips, shopping badge                                           |
| `--a1-cream`, `--a1-cream-2`, `--a1-muted`, `--a1-placeholder`                                                      | `#FFF9F2`, `#E9DED4`, `#CFC3B8`, `#B8ACA2`                                                     | Text on dark; placeholder passes AA on `#2B2421`                                                |
| `--a1-gold-hi`, `--a1-gold-wash-13/14/22`, `--a1-gold-line-strong/hot/nav`                                          | `#FFD464`; gold/alpha washes and hairline steps                                                | Gold accents, date chip, section icon chip, hairlines                                           |
| `--a1-nav`, `--a1-shadow-nav`, `--a1-shadow-medallion`, `--a1-shadow-search`                                        | `rgba(17,13,11,.97)`, nav shadow, Qila medallion ring, search shadow                           | Bottom bar and elevated A1 surfaces                                                             |
| `--a1-espresso`, `--a1-espresso-2`, `--a1-qila-disc`, `--a1-qila-head`                                              | `#211C19`, `#332B26`, `#FFF7F1`, `#FFFFFF`                                                     | Espresso pills/surfaces and Qila medallion disc/head overrides                                  |
| `--a1-wash-on-dark`, `--a1-wash-on-dark-strong`                                                                     | `rgba(255,255,255,.08)` / `rgba(255,255,255,.16)`                                              | Subtle/active white washes on dark A1 surfaces (tab hover, search clear, pressed borders)       |

- **Theme metadata**: `web/index.html`, `web/src/entry-server.tsx` (`<meta name="theme-color">`), and the PWA manifest in `web/vite.config.ts` use `#1A1513` (theme + background).
- **Focus & motion**: one deliberate focus scheme: the global `:focus-visible` ring inherits `--focus-ring` (`2.5px`, offset `2px`) — gold on dark A1 surfaces (`.a1-page-outer`/`.a1-canvas`, `.a1-hero`, `.a1-search`, `.a1-tabbar`, `.a1-topbar`) and berry on light surfaces (`.a1-card`, `.a1-panel`, `.a1-brochure`, `[role="dialog"]` including DatePickerModal buttons, `.a1-focus-light` offline/429/5xx StatePanels, and still-light pages); per-instance Tailwind outline utilities may override. Computed outline contrast: gold `#F5A617` is `6.88:1` on the lightest hero stop (`#40242B`), `7.52:1` on search, `8.92:1` on canvas and `9.53:1` on nav; berry `#C20E56` is `6.02:1` on `#FFFFFF`, `5.88:1` on `#FFFCF7`, `5.41:1` on `#FAF2E5`, `5.13:1` on `#F3ECE2` and `5.67:1` on `#FFF7ED`. `web/e2e/keyboard-focus.spec.ts` checks the Home date-picker modal and light StatePanel rings plus the gold hero-chip ring. `prefers-reduced-motion: reduce` disables `.a1-card`/`.a1-brochure` hover translation (skeleton shimmer stays disabled globally).
- **Wave 1 application (Home + shared shell only)**: Home gets `.a1-page-outer` + `.a1-canvas`; other public routes and `/admin*` stay on `bg-bg text-ink` until waves 2–4. The shared bottom nav (`.a1-tabbar`, 65px) and search pill (`InputBar`/`GlobalSearchBar`, 52px min-height) are A1 across public routes; `/admin*` keeps its own light header and column. Home header (`.a1-topbar`) uses a transparent `BrandLogo` inside a `40×40` porcelain `.a1-brand-tile` with gold ring, cream Fraunces wordmark and gold `Sparkle`, with no divider rule under the lockup (owner review 2026-12-26); the porcelain tile is the scoped §2 transparency exception for the owner-selected A1 mockup. Bottom nav keeps the five real tabs: active `.a1-tab` cell is a berry gradient with a 4px gold top dot, extrabold label and `aria-current="page"`; the shopping badge is gold; inactive labels are muted.
- **Home**: `.a1-hero` summary card with a top-right gold glow, 80px Qila medallion (same `data-testid="home-hero-mascot"`, no-overlap geometry), gold date chip + clear ×, berry CTA, gold count inside the single `h1` (`data-testid="home-hero-count"`), cream scope, gold `ShieldCheck` proof. Sections keep their live order and copy; headings get decorative gold icon chips (`Flame` for Diskon terbesar, `BadgeCheck` for Baru Diverifikasi, `Eye` for Dari Pantauanmu, `BookOpen` for Brosur Aktif, `aria-hidden`) beside the cream Fraunces `h2`, gold `Lihat semua` / `Semua brosur` links, and `22px` vertical rhythm. Offer cards are porcelain `.a1-card` (`20px` radius, gold hairline, deterministic gold/berry media gradient, gold discount pill top-left, illustrative badge bottom-left so it never collides with the top-right add button at 320/390, icon-only 44px top-right add button with a centered 20px icon — gold `ShoppingBasket` on espresso, berry gradient + `a1-gold-hi` `Check` when pressed, accessible name `Tambah ke Belanja` / `Di Belanja` unchanged — berry 22px price via `PriceDisplay`, mild warm-neutral `ExpiryBadge` with `border-line bg-surface-2 font-semibold text-ink-2` and `text-ink-3` clock, today stays `warn-soft`/`warn-ink`). Home brochure cards use `CampaignCard tone="a1"` (`.a1-brochure` shares `.a1-card`’s porcelain gradient/hairline/shadow; dark ink title with `berry-deep` hover/detail, `text-ink-2/3` metadata with muted `gold-ink` icons, no current “Aktif” pill on Home so the title starts at the top while non-current pills stay, metrics chips ordered item count → page count → `ExpiryBadge` and right-aligned (`justify-end`), `bg-gold-soft text-gold-ink` item count, `bg-surface-2 text-ink-2` ended pill, emerald-soft status, `border-line bg-surface-2` cover tile, light `StoreBadge tone="a1"` `border-a1-gold-line-mid bg-surface-2 text-ink-2`), while `/campaigns` stays `tone="light"` (keeps the current “Aktif” pill and left-aligned metrics). Shared compact rows use `.a1-panel` (`16px` radius) with an in-flow icon-only 44px add button and the same centered 20px icon; `StatePanel` loading/empty/no-filter use porcelain `.a1-panel` + ink copy, while offline/429/5xx keep semantic warn/danger panels with berry focus rings (`.a1-focus-light`).
- **Measured wave 1 Home** (`?fixture=partial-total`, `id`, real Chromium on the fixture build, after the owner review removals): at `390×844` the hero is `150.2px` high, first offer card top is `368.2px`, the `h1` (`4 promo`) is one line (`28.5px` line box), search pill `54px`, nav `65px`; 22 interactive targets with min `44×44px`, one `h1`, no horizontal overflow, 0 console/page errors. At `1440×900`: hero `150.2px`, first card top `368.2px`, `520px` centered column, `65px` nav, one `h1`, no overflow, 0 console/page errors. A production-like `312 promo` / `312 promos` payload also keeps the h1 on one line at `390×844` in both locales (`150.2px` hero / `368.2px` first card). For comparison the A1 mockup itself measures hero `200.2px` / first card `418.2px` at 390. The old v1 Home fold target (`≤330px`) is therefore superseded by A1; wave 4 re-baselines fold targets and finalizes this guide.

---

## 4. Information Architecture & Navigation

### 4.1 Top App Bar (Home)

- **Left**: Transparent `RumaQ` SVG mark (`36px`) + `RumaQ` wordmark, no tagline (owner decision 2026-12-26, #1090; the product-detail header uses the same lockup). In A1 wave 1 (#1161) the Home header wraps the transparent mark in a `40×40` porcelain brand tile with a gold ring, a cream Fraunces wordmark, and a gold sparkle (mockup `.brand-tile`); this is the scoped §2 transparency exception for the owner-selected A1 mockup, and the logo still never sits inside content cards. Still-light tabs keep the bare transparent mark and no tiles until waves 2–4. The header is the brand lockup only — no actions.
- **Right**: nothing that duplicates a bottom-nav destination. Profil is a tab and Favorit lives inside the Belanja tab (§4.2), so neither gets a header shortcut. Bell is reserved for future account-only alerts (v2 Phase 8+) and must not open a guest storage notice.

### 4.2 Primary Navigation (5 Labelled Destinations)

**Mobile** (`<md`): fixed bottom bar, `repeat(5, 1fr)`, `≥44×44px` hit targets, `safe-area-inset-bottom`, **visible text label under every icon** (12px floor; active label goes extra-bold), and an active indicator that does not rely on colour alone. In A1 wave 1 (#1161) the shared public bar is dark espresso glass (`rgba(17,13,11,.97)`) with a gold top hairline; the active cell is a berry gradient cell with a 4px gold dot at top center, an extrabold label and `aria-current="page"` (replacing the v1 3px top bar), the shopping badge is gold, and inactive labels are muted `#CFC3B8`. The bar is **65px tall** (64px cells + the 1px top border) plus the safe-area inset; `main` clears it with `pb-[calc(72px+env(safe-area-inset-bottom))]`. Each link fills its grid cell (~61×65 at 320px), and tab labels keep short English forms (`Flyers`, `Shop`) so they never wrap at 320px. `/admin*` keeps its light shell without this bar; waves 2–4 reuse the A1 bar on every public tab.

| Slot | Destination | Route        | Icon (`lucide-react`) | Badge                                                   |
| ---- | ----------- | ------------ | --------------------- | ------------------------------------------------------- |
| 1    | **Beranda** | `/`          | `Home`                | —                                                       |
| 2    | **Promo**   | `/promos`    | `Tag`                 | —                                                       |
| 3    | **Brosur**  | `/campaigns` | `BookOpen`            | —                                                       |
| 4    | **Belanja** | `/shopping`  | `ShoppingBasket`      | **Unchecked items only** (`tabular-nums`, hides at `0`) |
| 5    | **Profil**  | `/profile`   | `User`                | —                                                       |

- **The active tab is a pure function of the pathname** (`resolveActiveTab` in `web/src/components/nav-tabs.ts`, explicit branches, one unit test per branch): `/promos…` and `/products/…` → Promo; `/campaigns…` → Brosur; `/shopping…` and `/watchlist…` → Belanja; `/profile…` and `/household…` → Profil; `/` → Beranda; anything else (`/privacy`, `/credits`, `/admin/**`, unknown) → no tab. (`/household → Profil` is the owner decision of 2026-12-25 for the Profil-module route.)
- **Favorit is a segment inside Belanja** (owner decision 2026-12-24, amending v2-design §9.2). A `Belanja | Favorit` segmented control sits at the top of the tab (labels id `Belanja | Favorit` / en `List | Favorites`, group label `Bagian Belanja` / `Shopping sections`), with Belanja as the default. `/watchlist` stays a route, so `Pantau` and other links land on Favorit with that segment selected. The segment is a **labelled group of two links** carrying `aria-current="page"` — not a tablist — styled like the campaign tablist (dark fill on the selected half, 44px rows, bold 12px text); a page's only tablist remains the list switcher.
- **Guest device line**: the personal tab shows a static `Smartphone` line ("Tersimpan di perangkat ini. …") **only for guests who have saved at least one watch or list item**; with nothing saved the empty states already teach the model. No Bell anywhere — a Bell would promise alerts that do not exist.
- **Brosur keeps its tab.** With one store there are two live brochures, and both personal lists start empty for a guest. Replacing Brosur with Profil would have left two of five tabs empty at first run. On `/campaigns`, the page `h1` and scope line stay visible on phones while the subtitle is visually hidden below `sm` (`sr-only sm:not-sr-only`) and restored from `sm` up (#1114).
- Detail routes keep their parent tab active (product → Promo, campaign pages → Brosur, `/watchlist` → Belanja).
- No centre AI/Qila button (stripped by the phase 3 addendum).

**Desktop** (`≥md`): adaptive header or side rail with the same five labelled destinations, a ~1100–1200px content width, and multi-column grids (3–4 product columns). No fixed phone-width frame, and no bottom bar. _Until that desktop shell ships, every width shows the same bottom bar inside the 520px column — full-bleed at ≤520px, and its chrome capped at the 520px column width and centred on wider screens (#1044 interim)._

### 4.3 Home Screen Vertical Order

1. **Top Bar** (brand only, §4.1)
2. **Search pill** (`Cari merek atau nama produk…`). A1 wave 1 (#1161) replaces the dark square bar with the `52px` gold-edged `.a1-search` pill on `#2B2421` (gold submit button, 44px clear/submit targets). On Home the sticky `.a1-searchwrap` has `8px 16px 10px` padding and `main` starts with `pt-1` (4px), so the A1 search→hero gap is `14px` (matching the mockup); other tabs keep their own headers, and the `/promos` filter slab keeps its `12px` gap under the Promos search bar.
3. **Compact Summary** (`--dark`, one card, normal `p-4` padding, production-like v1 content measured at 320/360/390/1440: default and date-only are 191px at 320 in both locales, 174px at 360 in Indonesian and at 390 in Indonesian, 191px at 360 in English, 146px at 390 in English and at 1440 in both locales; CTA states are 211px at 320 in both locales and at 360 in English, 194px at 360 in Indonesian and at 390 with a selected date in both locales, 174px at 390 in Indonesian CTA-only, and 146px at 390 in English CTA-only and at 1440 in every state — no CTA row duplicating tabs; ≤150px now holds where the h1 fits one line beside the 80px mascot). Five lines in order: (1) the date chip — opens the single-date picker, with an inline × that clears the date — sharing the top row with (5) the at most one contextual CTA (`Belanja (2)`, only when the list has unchecked items) where width allows; the CTA wraps onto a second row instead of truncating when the chip and CTA cannot fit beside the mascot — at 320px and 360px in every CTA state in both locales, and at 390px with a selected date + CTA in both locales; (2) the verified count as the page's `h1`, count plus unit (`312 promo` / `312 promos`), never the bare number; (3) the scope line — region name when the API provides one, else the retailer short name alone; (4) last check only (`Diperiksa 25 Des, 05.29 WIB` / `Last checked 25 Dec, 05:29 WIB`) with the gold `ShieldCheck`; reads `Belum ada pemeriksaan selesai` / `No completed check yet` when no check exists. The API `scope.validUntil` field stays in the contract but is no longer printed in the hero (owner review 2026-12-26). No aggregate savings figure, no static `Lihat semua` pills. A decorative 80px Qila mascot sits in the top-right corner (§8.1): it is floated into the hero's content corner with an 8px left margin (`float-right ml-2 h-20 w-20`, an 88px margin box) so its 80px box ends at content y=80. The flex top row and the h1/scope line boxes automatically narrow beside it only while they share that vertical band — keeping the date chip, contextual CTA, `h1` and scope line clear of it and wrapping the h1 when the remaining width is too small — while the last-checked proof line always starts below the mascot (content y≥97) and keeps full width. The date chip keeps the full weekday (§5.4): at 320px the narrowed 168px row shrinks a long selected-date chip, so its label wraps balanced inside the 44px date button (`min-w-0 text-balance wrap-break-word`) instead of overflowing into the clear × — measured chip 168×46px, date button 122px, 88×32px two-line label box with the text ending ≥8px before the clear hit box and ≥23px before the × glyph; chip, button and label scrollWidth all equal clientWidth. At 360px and wider the narrowed row is ≥208px, so even the widest natural chip (197px, `Wednesday 30 Sept`) stays on one line. **A1 wave 1 (#1161):** the card is `.a1-hero` (berry-ribbon espresso gradient, gold border, top-right gold glow), the Qila sits inside a gold + berry medallion ring, the date chip is gold, the CTA is the berry gradient pill, the count number is gold inside the h1, and the proof line carries a gold `ShieldCheck`. Line order, date-chip behavior and the 80px/no-overlap contract are unchanged; per owner review (2026-12-26) the h1 unit is `promo` / `promos` (no “terverifikasi”), the hero proof prints only the last check (no validity date), and section headings use icon chips instead of numbers. With `?fixture=partial-total` the A1 hero measures `150.2px` at `390×844` (first card top `368.2px`) and `150.2px` at `1440×900` (first card top `368.2px`); a production-like 312 count also keeps the h1 on one line at 390 in id and en (`150.2px` / `368.2px`).
4. **`Diskon terbesar`** — horizontal row sorted by discount percentage (owner decision D2, 2026-12-24; a vertical single-column list in the compact card view, §5.1). Only offers with a discount of at least 1% after rounding, same card anatomy, no rank badge, no static `Top N` label. Never call it popular/terpopuler unless a real popularity signal exists. The row is composed on the server from every current offer in scope, not from the other Home sections; it is shorter than eight when fewer offers qualify and is never padded.
5. **`Baru diverifikasi`** — newly approved offers, excluding any offer already shown in row 4 (no offer appears twice on Home). When a date filter is active, its `Lihat semua` link carries the date.
6. **`Brosur aktif`** — the shared full-width campaign card, single column (same card as `/campaigns`; single column there too when only one brochure is active). The per-campaign expiry badge stays: it is validity truth. On Home A1 cards the current “Aktif” pill is omitted (the section already names it) and the metrics chips read item count → page count → expiry, right-aligned; non-current status pills and `/campaigns` stay unchanged.

> Fold targets: first product card top ≤330px at 390×844 — default state measured 328.5px at 1440 in both locales and at 390 in English (356.5px at 360 in Indonesian and at 390 in Indonesian, where the h1 wraps beside the 80px mascot; 373.5px at 320 in both locales and at 360 in English; with a CTA it is 328.5px at 1440 and at 390 English CTA-only, 356.5px at 390 Indonesian CTA-only, 376.5px at 360 Indonesian and at 390 with a selected date in both locales, and 393.5px at 320 in both locales and at 360 English with a CTA — past this target at 320–390 except 390 English default/CTA-only and 1440). The ≤330 allowance is a measured allowance, not a separate owner-approved relaxation: it is the direct result of #1090's owner-requested 12px search→hero gap and normal `p-4` hero padding (hero 128px → 146px, gap 24px → 12px, net ≈ +6px vs main), so the old ≤325px target (#1042, relaxed from ≤300px) no longer holds. Standardizing the decorative mascot at 80px (#1104) replaces the old 48px/`pr-14`/`h1`-bottom contract with an 88px floated clearance band; where the `h1` must wrap beside it, the hero adds one 28px line (320 and 360 in both locales, 390 Indonesian), keeping 1440 at 328.5px. Two measured cells sit on sub-pixel boundaries: 360 English default `h1` is 208.41px in the 208px band (wraps by 0.41px) and 390 English CTA-only chip+gap+CTA is 237px in the 238px row (fits by 1px), so the 191px/146px heights there are font-rasterisation sensitive. The 320px selected-date chip keeps the same 46px height when its full weekday label wraps, so the fold numbers do not change for date states. First price fully visible above the fixed nav at 375×667 (manual: price bottom 596.5px vs nav top 602px in Indonesian, 568.5px in English). If the page lands taller, cut hero padding first, then the gap to the first section — never the label row. **A1 wave 1 (#1161):** the A1 mockup's hero is taller than the v1 hero (mockup at 390 measures `200.2px` / first card top `418.2px`), so these v1 fold numbers no longer describe Home; after the owner review removals wave 1 measures first card top `368.2px` at both 390 and 1440 with `?fixture=partial-total`. Wave 4 re-baselines fold targets.

> **Category chips (shipped, #1082)**: `/promos` carries a single-select chip rail of `Semua` plus 12 curated category groups, backed by `?category=<groupKey>` and the offers API `category=<slug>[,<slug>…]` filter. Visibility is counts-driven from the first-page `categoryCounts` (empty groups omitted; hidden with fewer than two non-empty groups unless a group is active). Uncategorised offers appear only under `Semua`; `Lainnya` is the taxonomy catch-all group, not uncategorised offers. See §5.8.

> **Known geometry / evidence limits**: committed unit tests assert layout classes (`p-4` hero, `float-right ml-2 h-20 w-20` 80px `aria-hidden` mascot, `pt-1` A1 Home gap under the sticky `pb-2.5` search wrap, `mt-3`/`mb-3` Promo slab, `sr-only sm:not-sr-only` Promos header and Brochures subtitle), the 80px size on every decorative Qila placement, and the date label's `min-w-0 text-balance wrap-break-word` wrap classes. **A1 wave 1 (#1161)** adds committed unit class/DOM assertions for `.a1-hero`, `.a1-page-outer`/`.a1-canvas`, `.a1-topbar`/`.a1-brand-tile`, `.a1-search`, `.a1-tabbar`/`.a1-tab-active`, `.a1-card` (`20px`), `.a1-panel` (`16px`), `.a1-brochure` (and `/campaigns` staying `tone="light"`), the decorative gold section icon chips (`Flame`/`BadgeCheck`/`Eye`/`BookOpen`), the mild `ExpiryBadge` classes (today stays warning), `a1-focus-light` on offline/5xx panels, and the icon-only `44×44px` add button (accessible name, `aria-pressed`, centered 20px `h-5 w-5` `ShoppingBasket`/`Check`, no visible text) in both image and compact cards, plus the A1 brochure current-pill omission, non-current pills and right-aligned item count → page count → expiry metrics; the v1 measurement narratives below remain historical evidence and wave 4 rewrites them for A1. Committed e2e (`web/e2e/responsive-matrix.spec.ts`) asserts the loaded hero data lines render (`home-hero-count` plus scope and last-checked paragraphs, so a fallback/error hero cannot pass vacuously), the 80px mascot renders with no overlap against hero text/controls, no horizontal overflow at 320/390 in id/en for default and date+CTA with `?fixture=one`, the h1 stays one line at 390 in id/en (including a mocked production-like `312 promo` / `312 promos` payload), the illustrative badge, discount pill and icon-only add button do not intersect at 320/390 in id/en (add button `44×44px`, discount top-left, add top-right, illustrative bottom-left), the Home A1 brochure card hides the current status pill and right-aligns item count → page count → expiry chips without overlap at 320/390 in id/en, and the date chip's label lines, clear × hit box/icon and mascot do not overlap, taps at label line edges hit the date button, a tap on × hits clear, and chip/button/label scrollWidth equals clientWidth; dedicated 320px tests cover `2026-12-30` en (`Wednesday 30 Dec`), `2026-09-30` en (`Wednesday 30 Sept`), `2026-12-30` id (`Rabu, 30 Des`) and `2026-08-30` id (`Minggu, 30 Agu`), including tapping the last label line to open the picker and clearing via ×. Committed e2e (`web/e2e/keyboard-focus.spec.ts`) also asserts the gold hero date-chip focus ring and berry focus rings with ≥3:1 computed contrast across the Home date-picker modal controls and light StatePanel (offline warn + empty porcelain). The 2024–2028 date-label sweep (1,827 unique labels per locale) is manual Chromium evidence: at 320px every label stays inside a 168×46px chip and an 88×32px two-line label box (max two lines, label text right ≤147px, clear hit box starts at x=155 and × glyph at x=170–184, mascot at x=208–288, ≥8px label-to-clear-hit-box gap); at 360/390/1440 all labels stay one line (max natural chip 197px en / 172px id). The gap, overlap and wrap measurements cited in §4.3 are manual Playwright evidence at 320/360/390/1440 (id/en) against the fixture build served a production-like `/api/v1/home` payload (312 promos, last check 24 Dec, 16:43 WIB; v1 copy carried a validity date that the wave-1 owner review removed); with `?fixture=one` (1 promo, 4 Dec) the shorter h1/proof lines remove some wraps (for example 390 Indonesian default 146px / 328.5px, 360 English default 146px / 328.5px, 320 English default 163px / 345.5px). The 375×667 first-price check is also manual: price bottom 596.5px (id) / 568.5px (en) vs nav top 602px.

### 4.4 Unified Mental Model (Never Break)

| Concept              | Indonesian Label              | Icon                       | Action                                                                          |
| -------------------- | ----------------------------- | -------------------------- | ------------------------------------------------------------------------------- |
| Add to Shopping List | `Belanja` / basket icon → `✓` | `ShoppingBasket` / `check` | Adds/removes product in **Daftar Belanja** (icon-only on A1 offer cards, #1161) |
| Check off in store   | _(circle tick)_               | `check`                    | Marks item as already in physical basket; **auto-sinks to bottom**              |
| Watch a product      | `Pantau` / `Dipantau`         | `bookmark`                 | Adds product/keyword to **Favorit & Pantauan** (no guest alert promise)         |
| View original flyer  | `Brosur Hal. X`               | `book`                     | Opens Brochure sheet directly to that product's page                            |

---

## 5. Component Contracts

### 5.1 Unified Product Card (`pcard`)

Used identically across **Diskon terbesar (horizontal)**, **Baru diverifikasi**, **Promo/Search grid**, and **Brochure parsed view** (never add one-off badges like `#1` that break card consistency). In the brochure product tab the card's store footer is hidden and the brochure header carries the store, validity dates and `Harga tertera di brosur` once instead of on every card.

**A1 wave 1 card treatment (#1161):** the shared `OfferTile` renders a porcelain `.a1-card` (`20px` radius, `#FFFCF7→#FAF2E5`, gold hairline `.42`, shadow), a deterministic gold/berry media gradient behind the real packshot or `Package` fallback, a gold discount pill at media top-left, an illustrative-photo badge at media bottom-left, an icon-only `44×44px` add button at top-right with a centered 20px icon (`h-5 w-5` `ShoppingBasket` in gold on the espresso surface; berry gradient + `a1-gold-hi` `Check` when pressed; accessible name `Tambah ke Belanja` / `Di Belanja` unchanged), the berry `22px` price via `PriceDisplay` (with `sr-only` full `Rp ...` text and `.rp` at `max(12px, 0.58em)`), and a mild warm-neutral `ExpiryBadge` (`border-line bg-surface-2 font-semibold text-ink-2`, clock `text-ink-3`; `Berakhir hari ini` stays `warn-soft`/`warn-ink`). Media framing (`aspect-[4/3]`, `object-cover object-top`, fallback tile) is unchanged pending D3. Compact rows use `.a1-panel` (`16px` radius) with the same price/badge/footer rules and the in-flow icon-only `44px` add button (same centered 20px icon). Dark ink on porcelain keeps shared cards AA-readable on still-light pages until waves 2–4; Home brochure cards opt into `CampaignCard tone="a1"` (`.a1-brochure` shares the `.a1-card` porcelain gradient/hairline/shadow, with ink text, light chips, `border-line bg-surface-2` cover and light `StoreBadge tone="a1"`; on Home the current “Aktif” pill is omitted, non-current pills remain, and item count → page count → expiry chips are right-aligned), while `/campaigns` stays `tone="light"` (current pill retained, metrics left-aligned). The Home hero contextual CTA (`Belanja (n)`) and the product-detail sticky bar keep their visible labels.

1. **Media**: Full-bleed photo. _Framing (ratio and `cover` vs `contain`) is pending owner decision D3, which is tied to the owner's upcoming image-sourcing plan. Until then, do not change the framing, and never silently crop pack-size text._ Interim (owner decision 2026-12-24, [#1006](https://github.com/ahaqqu/RumaQ/issues/1006)): an offer without a packshot shows its brochure evidence tile, whole (`contain`) on a neutral backing. Packshot framing stays pending D3.
   - Badges: Discount pill (`-29%`, `--gold`) + expiry (`Berakhir hari ini` / `Besok` / `Sisa n hari` — never `0 hr` or a bare `n hr`). At most two condition badges per card; quantity-limit and PWP detail live on the product page.
   - Top-right action: `≥44×44px` icon-only add button (`ShoppingBasket` in gold on espresso; `Check` in `a1-gold-hi` on a berry gradient when pressed, #1161), accessible name `Tambah ke Belanja` / `Di Belanja` matching the product page (#1003), and a polite `Ditambahkan ke Belanja` / `Added to Shopping` status toast on add only — never on remove — auto-dismissing after ~3 s above the bottom nav (#1040). The Home hero CTA and product-detail sticky bar stay labelled (`Belanja (n)` / `Tambah ke Belanja` / `Di Belanja`).
2. **Body**:
   - Line 1 (Primary): **Brand + Product** combined title (`formatProductTitle`), `15.5px`, `800`, `--dark`, up to 2 lines (`line-clamp-2`, never single-line truncated). Branded products show `Brand Product` (`365 Facial Tissue`, `Prochiz Keju`); brand-less products show the product name alone (`Ikan Shisamo`). Never repeat the brand (`Sania Sania`) or the unit (`1 kg · kg`).
   - Line 2 (Descriptor): Size/format on its own line (`12px+`, `500`, `--ink-3`).
   - Line 3 (Price): Promo price (`22px`, `800`, `--berry-deep`, `.rp` at `0.58em`) + strikethrough normal price (`12px`, `--ink-3`, wraps to its own line rather than clipping).
   - Line 4 (Store Footer): Concise pill (`--bg` fill, `--line` border) with `8px` store color dot + **retailer short name** (`Superindo`, region goes in the Home hero scope line) on left, and **`Termurah`** (`--emerald-soft` / `--emerald-ink`) on right **only when ≥2 stores are enabled and it is true**. Hide the footer when only one store is enabled. **NEVER** cram verbose strings like `"-Rp3rb vs 3 toko"` onto cards; put multi-store breakdowns inside the Item Detail Sheet.

**Rail width variant (owner decision, 2026-12-26)**: the Home `Diskon terbesar` horizontal rail fixes its card at `192px` (`w-[192px] shrink-0`), a deliberate wider variant of the ~`173px` two-column grid card used by Home "Baru diverifikasi" and the Promo/Search grid (approved step-6 prototype `.pcard.rail-w{width:192px}`). Keep the rail at 192px — do not unify its width with the 173px grid.

**Compact card view variant (owner request 2026-12-26, [#1105](https://github.com/ahaqqu/RumaQ/issues/1105))**: Card view is a device-local preference (`rumaq:card-mode` in `localStorage`, values `image` (default) and `compact`, cross-tab synced via the `storage` event, SSR snapshot `image`), available to guests and signed-in shoppers with no account/API field (setting lives in Profil → Preferensi, §5.7). In compact mode every `OfferTile` surface — Home `Diskon terbesar` (the horizontal rail becomes a vertical list), `Baru diverifikasi`, `Dari Pantauanmu`, Promo/Search grid and empty-search fallback, and the campaign items tab — lays out as a single-column list (`grid-cols-1`, `gap-2`). Each row is a dense full-width list item:

- **Omits** the media block entirely (no packshot `<img>`, no `Package` placeholder, no illustrative-photo badge) and the top-right absolute add overlay.
- **Keeps** the combined **Brand + Product** title (`14px`, `800`, up to 2 lines via `line-clamp-2`), descriptor line (`12px`), promo price (`22px`) with struck reference (`12px`), the secondary member/discount/days/condition badges, and the store footer under the same `showStoreFooter` / ≥2-store rules.
- **Add pill**: in-flow icon-only `44×44px` add button beside the text column (`min-h-[44px] min-w-[44px]`, centered 20px `ShoppingBasket`/`Check` icons, accessible name `Tambah ke Belanja` / `Di Belanja` unchanged). It is a sibling of the product `<Link>`, never nested inside it; the whole row remains clickable through the link.
- **Geometry**: list-row radius `16px`, `12px` type floor, no horizontal overflow at `320/360/390/1440` in `id` and `en`; the text column clamps/truncates and may wrap the price/badge rows at narrow widths while keeping the `44px` add target. Measured with the deterministic fixtures (2026-12-26, A1 wave 1 #1161): at `390×844` compact rows are `61.7–85.9px` on `/promos?fixture=partial-total` (all 4 fixture offers visible; the 523px list viewport above the tab bar fits 5 such rows) and `101.5px` on `/promos?fixture=long` with 2-line titles (4 full rows visible), versus `261.6–279.6px` for the image cards. At `320×568` compact rows are `77.3–101.5px` in both `id` and `en`; at `1440×900` the 520px column stays single-column (`61.7–85.9px` on `/promos?fixture=partial-total`, `101.5px` on `/promos?fixture=long`), while campaign items inside the existing `lg:grid-cols-12` split panel measure `99.3–141.3px` at 275px wide. Every viewport/locale cell has zero horizontal overflow and one `h1` per page. The Profile Card view buttons stay `44px` tall (`119×44` at 320, `154×44` at 390, `219×44` at 1440). Committed assertions live in `web/e2e/card-mode-compact.spec.ts` (320/360/390/1440, `id` + `en`).
- Watchlist cards and the product detail page stay unchanged; default image mode keeps the same markup and behavior with the A1 porcelain treatment (#1161).

### 5.2 Daftar Belanja (Shopping Checklist)

- **Grouping**: Automatically grouped by cheapest supermarket (with per-store item count & subtotal).
- **Auto-Sink Ordering (CRITICAL)**:
  - Within each supermarket group, **unchecked items MUST always sort above checked items**.
  - Supermarket groups that still have unchecked items MUST sort above supermarket groups where all items are already checked.
  - Checked items display strikethrough title, muted `--surface-2` background, and emerald check circle so remaining items stand out effortlessly in the supermarket aisle.
- **Touch-safe delete**: Dedicated visible trash icon button on every row (never hover-only).
- **Custom item units**: A custom item row shows its saved unit beside the quantity value (`2 tabung`), matching the quantity text used in the WhatsApp export; without a saved unit it shows the bare number. Non-custom rows keep the bare quantity, and the quantity control's accessible name includes the quantity and unit.
- **WhatsApp Share**: One-tap copy/share summary formatted for Indonesian household chat coordination.

### 5.3 Item Comparison Sheet

- Hero image + discount badge → Brand (`h2`) + Name & unit → Emerald Best-Price callout → Unit-price fairness bar (`Setara Rp12.980/kg`) → All-store visual bar comparison with `+Rp...` diff → 3-month price sparkline → Promo validity dates (safe Nov–Dec calendar math!) → 3 equal-clarity actions (`Pantau`, `Daftar`, `Brosur Hal. X`).

### 5.4 Date & Calendar Filter Rules

- **3 filter modes supported**:
  1. **No date filter (`null`)**: `"Semua promo aktif"` — shows all active promos across every date. Users MUST be able to clear the date filter in 1 tap (via `✕` next to the Hero date pill or `"Semua promo aktif"` inside the calendar sheet).
  2. **Single date**: Full Indonesian weekday name ALWAYS (`Sabtu, 28 Nov`, `Rabu, 25 Nov` via `weekday: 'long'`). **NEVER** abbreviate weekdays. When the Home hero chip narrows at 320px, the full weekday label wraps onto two lines inside the date button; never abbreviate or truncate it to fit.
  3. **Date range**: Tap a start date then an end date to show all promos overlapping that window (`promoFrom <= rangeEnd && promoTo >= rangeStart`), with generic quick presets (`Semua promo aktif`, `Hari ini`).
- **Uniform calendar grid**: Always set `table-layout: fixed` and fixed cell button height (`44px`) so labels like `"Hari ini"` or `"Des"` NEVER expand one column larger than sibling date cells.
- **Cross-month safety**: Always construct dates via `new Date(year, monthIndex, daySerial)` so values `> 30` roll accurately into the next month (never render `"34 Nov"`).

### 5.5 Destructive Actions Rule

- Destructive secondary buttons (like `"Hapus semua"` next to `"Salin ke WhatsApp"`) use **soft Berry tint** (`background: var(--berry-soft)`, `border: #F3C4D7`, `color: var(--berry-deep)`) — visually harmonizing with the Berry brand palette while avoiding a loud solid fill that could invite accidental taps over the constructive action.

### 5.6 Product Detail (`/products/:productId`)

One product, one price block, one primary action (#1003). Mobile block order:

1. **Header and back row** — brand-only app header, then the `Promo` back row with its 44px target kept.
2. **Identity card** — image 112×112 at 390px (96×96 at 360px), whole image (`contain`) or the package placeholder with a 12px `Gambar tidak tersedia` / `Image unavailable` caption; brand, name at 20px over at most two lines, category chip and size. `Pantau` is a 44×44 icon button by the title (accessible name `Pantau produk ini` / `Produk dipantau`, filled and gold-tinted while watched). An illustrative image shows the short `Foto ilustrasi` / `Illustrative photo` chip beside the image.
3. **Price and conditions** — one `ConditionBadges` block for the selected offer: price, strikethrough, discount pill, member row, and the full condition chips (member-only, multi-buy with bundle total and price per piece, `Maks. n pcs/transaksi`, PWP). A single offer renders no heading, no count and no chooser; two or more offers render a `Pilih toko` / `Choose store` chip row above the price, cheapest shelf offer selected by default, and choosing a chip swaps price, conditions, validity and proof in place.
4. **Validity line** — under the chips: retailer short name (`Termurah` only when ≥2 stores are enabled and true) and `Berlaku …`.
5. **Primary action** — `Tambah ke Belanja`, full width, 48px; after adding it reads `Di Belanja` and toggles. Inactive offers disable it and say the offer cannot be added. No quantity stepper here (quantities are edited in Daftar Belanja); guests and signed-in users get the same control with no login prompt.
6. **Context links** — the campaign link, then `Laporkan kesalahan`, as two stacked text links.
7. **Merged brochure proof** — one `Bukti brosur` / `Brochure proof` crop tile opening the zoom dialog, whose title is `Bukti produk dari potongan brosur` / `Product proof from brochure crop` (the only place that phrase renders); underneath, `Lihat brosur (Hal. n)` / `View brochure (Page n)` and `Buka sumber resmi` / `Open official source` as two text links. The inline full-page image is not shown.
8. **Sticky add bar** — nothing sticks at scroll 0. Once the zero-height sentinel before the price block scrolls out of the top of the viewport, a 56px bar docks above the tab bar (`bottom: var(--tabbar-h) + env(safe-area-inset-bottom)`, `z-30`, below the bar's `z-40` and dialogs' `z-50`) with the compact price and a 44px `Tambah ke Belanja`. On a short viewport whose whole scroll range cannot move the sentinel strictly above the top edge (at max scroll its top stays ≥ 0, which the observer's `top < 0` rule never matches), the bar instead docks as soon as the page is scrolled (`scrollY > 0`) and hides again at the top: measured at 390×640 with one offer (deterministic fixture; measured snapshot 2026-12-26: document 715px, 75px scrollable, sentinel 268px down), an observer-only trigger never fires; after scrolling, the bar docks and its 56px bottom-padding growth lets the proof scroll above it. The trigger is re-evaluated whenever the viewport or content height changes (window resize plus a `ResizeObserver` on the page content), so resizing between a fitting and a short viewport swaps the observer and the scroll fallback cleanly. At 360×740, 390×844 and 1440×900 the same page fits the viewport (0 scrollable), so the bar does not appear; on taller pages with enough content for the sentinel to leave the top edge, only the scroll-out trigger runs. Verified with the deterministic fixture in Playwright at 390×640 (dock on scroll and resize into/out of the short viewport), 360×740, 390×844, 1440×900 (no dock) and 390×480 (observer trigger retained); not re-verified on live production in this change. It disappears when the price block returns, never appears for an inactive offer, reads the shell-owned `--tabbar-h` variable so any tab-bar height stays correct, and grows the page's bottom padding by its height so the last links can scroll above it.

No text on the product page is below 12px.

### 5.7 Profile Preferences

Profil → Preferensi / Preferences exposes the local and account preferences in one `@container` card (one full-width control row per item at 320–390; `@2xl:grid-cols-2` when the card's own container widens):

- **Wilayah pilihan / Preferred region** and **Bahasa / Language** — account-synced when signed in, guest-local otherwise.
- **Tipe harga / Price type** (`Member` / `Non-member`) — device-local (`rumaq:is-member`), chooses which price a card displays.
- **Tampilan kartu / Card view** (#1105) — device-local (`rumaq:card-mode`, default `image`): a two-button segmented control (`role="group"`, `aria-pressed`, `min-h-[44px]` per button, dark fill on the active half) with `Dengan gambar` / `With image` and `Ringkas` / `Compact`, helper copy `Berlaku di perangkat ini.` / `Applies on this device.`. It applies to every `OfferTile` surface — Home, Promos/Search and its empty-search fallback, and campaign items (§5.1); watchlist cards and the product detail page stay unchanged. It is kept on sign-out/local-data clear because it is not part of the guest store.

### 5.8 Promo Explorer filter slab & category chips

The `/promos` filter slab is the dark espresso card under the sticky search bar: store select (only when the scope has more than one store) → one compact date/sort row (`data-testid="promos-filter-row"`, 12px gap) → category chip rail → removable active-filter chips. Every control keeps a 44×44px target and the 12px type floor.

- **Mobile heading**: below `sm` the page `h1` (`Cari & Filter Promo` / `Search & Filter Promos`) is visually hidden (`sr-only sm:not-sr-only`) so the sticky search field leads, consuming no header height or `space-y-4` gap; it stays in the DOM, accessibility/SEO tree and one-`h1` contract, and renders in its 44px header row unchanged from `sm` up (#1114).

- **Chip rail**: `role="group"` labelled `Kategori` / `Category` (`data-testid="promos-category-row"`), a horizontal scroll rail with a hidden scrollbar (`overflow-x-auto`, `-mx-4 px-4 py-1`) contained inside the slab so it never widens the document at 320/360/390. Buttons are `<button type="button">` with `aria-pressed`, `min-h-[44px] min-w-[44px] shrink-0`, `text-xs`, gold active styling matching the active date trigger, and the `focus-visible:outline-gold` ring.
- **Groups & URL**: `Semua` (`common.allCategories`) plus the 12 curated groups in `web/src/features/catalog/category-groups.ts` covering all 49 sealed v0.4 taxonomy buckets exactly once. The URL is single-select `?category=<groupKey>`; `Semua` is the absence of the parameter. Reselecting the active chip or tapping `Semua` clears it; an active group adds a removable filter chip with the same 44px ×, and `Hapus semua` / `Clear all` appears with two or more chips. Selecting a chip preserves region/store/date/q/sort; a `GlobalSearchBar` submit or clear on `/promos` preserves the validated `category`.
- **Data-driven visibility**: first-page `categoryCounts` (all active filters applied, category ignored, uncategorised excluded) are summed into group counts; only non-empty groups render, plus the active deep-link group in its curated position. The rail renders once the first page arrives, when at least two groups are non-empty or a group is active — hidden while pending, for a one-group scope, and for a fully uncategorised scope.
- **Semantics**: offers with a null category appear under `Semua` only; selecting any group excludes them. `Lainnya` is the 7-slug catch-all taxonomy group, not uncategorised offers.
- **No-result**: a category-only miss keeps the active chip × as the single reset (no duplicate panel button); category + q shows both chips and `Hapus semua`; the date-only note is suppressed while a category is active. The category label is not added to the query/date summary.

---

## 6. Iconography Governance

1. **One concept = one icon**:
   - **Bookmark (`Bookmark`)** = the Favorit segment inside Belanja, and the Pantau action. Never show a static keyword count as a badge.
   - **Bell (`Bell`)** is reserved for future account-only alerts. Do not use it for guest surfaces.
   - **Home (`Home`)** = Beranda · **Tag (`Tag`)** = Promo · **User (`User`)** = Profil.
   - **Book (`BookOpen`)** = Brosur tab, Katalog Brosur & Lihat Brosur.
   - **Basket (`ShoppingBasket`)** = Daftar Belanja; also the A1 offer-card add icon in its icon-only add button (#1161).
   - **Plus / Check (`plus` / `check`)** = Tambah/Sudah di Daftar on labelled actions; A1 offer cards pair `ShoppingBasket` / `Check` in the icon-only slot (#1161).
2. **Library**: `lucide-react` only.
3. **Stroke consistency**: Uniform `24×24` viewBox, `stroke-width: 2`, `stroke-linecap: round`, `stroke-linejoin: round`.

---

## 7. Copywriting & Tone of Voice (Indonesian Gen-Z / Modern Household)

- **Voice**: Smart, warm, practical, slightly witty — like a savvy friend who always knows where the best deal is.
- **No double headers (no uppercase eyebrows)**: Every view and bottom sheet uses ONE consistent header anatomy: `<h1>`/`<h2>` title + single concise `<p>` subtitle. Never stack redundant uppercase eyebrow labels (`FILTER TANGGAL` above `Pilih tanggal`, `KABAR HEMAT` above `Notifikasi harga`, etc.).
- **Page subtitles describe purpose, not how-to**: Explain _what_ the screen is (e.g., `"Catatan belanjamu, otomatis disusun per supermarket termurah."`), NEVER UI mechanics (`"begitu dicentang otomatis turun ke bawah"`).
- **Honest ranking copy**: A section label must describe the ranking actually used (`Diskon terbesar` for a discount sort). Never claim popularity without a real signal, and never hardcode alert thresholds (`"turun ≥10%"`).
- **Do / Don't Table**:

| Avoid (Cringe / Inaccurate / Verbose / Brittle) | Use Instead                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| `"Selamat pagi 👋 Rangkuman promo hari ini..."` | _(Omit greeting; show data directly)_                             |
| `"5 kebutuhan dapur"`                           | `"5 promo pilihan"` / `"barang harian"`                           |
| `"Pilihan pantauan"`                            | `"Promo untukmu"`                                                 |
| `"Promo terpopuler"` (discount-sorted)          | `"Diskon terbesar"`                                               |
| `"Kabar saat harga turun ≥10%"`                 | `"Kabar promo & turun harga"` / `"begitu ada promo menarik"`      |
| `"Begitu dicentang otomatis turun ke bawah"`    | `"Catatan belanjamu, otomatis disusun per supermarket termurah."` |
| `"0 hr"` / `"5 hr"`                             | `"Berakhir hari ini"` / `"Sisa 5 hari"`                           |
| `"Rab, 25 Nov"`                                 | `"Rabu, 25 Nov"`                                                  |
| `"Superindo · -Rp3rb vs 3 toko"`                | `"● Superindo   [Termurah]"`                                      |
| `"Rp64.900"` (same font size for Rp)            | `Rp` (`0.58em`) + `64.900` (`tabular-nums`)                       |

---

## 8. AI Virtual Assistant Character Spec — **Qila** (Locked)

**Qila** is RumaQ's official minimalist **Kakatua Monokel** (Cockatoo with Berry Q-Monocle) AI companion — designed around _"funny, elegant, and smart"_ with **strict 4-color theme discipline** and **≤ 5 bold geometric shapes** so Qila stays razor-sharp even at small sizes (`46px`).

### 8.1 Visual Identity (100% Theme Palette — Zero Outside Colors)

- **Head**: Pure **Warm Porcelain (`#FAF6F0`)** rounded silhouette.
- **Crest & Sparkle**: Sweeping 3-feather **Gold (`#F5A617` / `#FFD464`)** crest that animates subtly + golden sparkle glint.
- **Eyes & Curved Beak**: Crisp **Espresso (`#211C19`)** expressive eyes and curved cockatoo beak.
- **Signature Monocle**: **Berry-Magenta (`#C20E56`)** round monocle over the right eye with a diagonal **Q-handle** & delicate chain echoing the RumaQ House-Q logo.
- **Placement**:
  - Decorative (`aria-hidden`) on empty states, the sign-in entry, and the Home summary hero (owner decision 2026-12-26, #1090), with no AI/chat claims (phase 3 addendum T2). Every decorative placement — Home hero, `StatePanel` empty state, `SignInEntryCard`, Shopping empty state and Watchlist empty state — renders at the shared `80px` size (`QILA_DECORATION_SIZE` default in `QilaDecoration.tsx`, #1104).
  - In the Home hero it sits in the top-right corner at `80px` (`float-right ml-2 h-20 w-20` inside the `p-4` content corner, an 88px margin box): its 80px box ends at content y=80, the flex top row and h1/scope line boxes narrow beside it while they overlap that band (the `h1` wraps beside it at narrow widths), and the last-checked proof line starts below the mascot (content y≥97) with full width. In A1 wave 1 (#1161) the Home mascot sits inside a gold + berry medallion ring (`0 0 0 2px rgba(245,166,23,.8), 0 0 0 6px rgba(194,14,86,.42)` plus shadow) and overrides `--bg`/`--surface-2` to the medallion disc/head (`#FFF7F1`/`#FFFFFF`); its `data-testid="home-hero-mascot"` and 80px size are unchanged. At 320px a long selected-date label wraps balanced onto two lines inside its 44px date button instead of overflowing into the clear × (§4.3, §5.4). This replaces the old 48px/`pr-14`/"`h1` top 64 = mascot bottom 64" contract (§4.3).
  - _Not_ in the bottom nav, and not as a chat launcher, until an assistant ships.

### 8.2 Reactive Animation State Machine

Qila implements 4 lightweight CSS/SVG states (disabled cleanly under `prefers-reduced-motion: reduce`):

| State    | Trigger                                                                | Motion                                         | Expression                             |
| -------- | ---------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------- |
| `idle`   | Default resting state                                                  | Gentle float (`3.2s`) + natural blink (`4.4s`) | Friendly / witty eyes, gentle crest    |
| `happy`  | User adds item to Daftar, ticks basket, sets watch, or AI finds a deal | Joyful double-hop (`0.55s`)                    | Happy crescent eyes `^ ^`, open smile  |
| `search` | User types in Search input                                             | Curious side-to-side peek tilt (`1.1s`)        | Pupils shift sideways looking at query |
| `alert`  | User opens a big-discount product or expiring deal                     | Quick playful wiggle (`0.5s`)                  | Wide attentive eyes                    |

---

## 9. Authentication & Login UX (RumaQ + AutQ Split)

**Rule**: Once **AutQ** (central OIDC IdP for all `*-Q` apps) is live, **credential & OAuth login UI lives in AutQ**, NOT inside RumaQ — never collect passwords directly in client apps.

| Surface                                               | Owner     | Responsibility                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **RumaQ Auth Entry Screen** (`/login` or from Profil) | **RumaQ** | Warm on-brand value proposition (_why_ sign in: cross-device sync, watchlist backup, household sharing), single primary CTA **`Login dengan AutQ`** (`--berry`, per GLOSSARY rule 3). Do not add a `Lanjut tanpa login` detour on screens the guest is already using; on `/profile` the guest is already browsing. |
| **OIDC Hosted Sign-In Page** (`auth.autq.id`)         | **AutQ**  | Handles Google OAuth, optional Email/Password, sessions, rate limiting, and CSP, then redirects back to RumaQ seamlessly.                                                                                                                                                                                          |

---

## 10. Agent Pre-PR UX Verification Checklist

Before opening or approving any frontend UI PR, agents MUST verify:

- [ ] All colors come from Section 3 tokens (no rogue gradients, no legacy teal).
- [ ] Logo uses transparent SVG on web surfaces.
- [ ] Product cards show one combined **Brand + Product** title (brand first, up to 2 lines), render smaller `Rp` with `tabular-nums`, clip no title/size at 360px, and keep store footers to the retailer short name (+ `Termurah` only when multi-store and true).
- [ ] In the compact Card view, product rows omit the image block/illustrative badge/overlay pill, keep the title, descriptor, price, badges, footer and icon-only 44px add button as a sibling of the product link, list in a single column, and never overflow at 320/360/390/1440 in `id` and `en`, with one `h1` per page.
- [ ] Day labels use full Indonesian weekday names (`Sabtu, 28 Nov`), and dates crossing month boundaries render correctly.
- [ ] Checked checklist items automatically sink below unchecked items.
- [ ] Hit targets are ≥44×44px, no text is below 12px, and no action relies exclusively on `:hover`.
- [ ] Navigation shows five **labelled** destinations (Beranda, Promo, Brosur, Belanja, Profil), with Favorit as a segment inside Belanja and an active indicator; desktop uses the adaptive layout (§4.2); Bell is not used on guest surfaces.
- [ ] No section claims popularity, and no offer appears twice on Home.
- [ ] Animations respect `@media (prefers-reduced-motion: reduce)`.
