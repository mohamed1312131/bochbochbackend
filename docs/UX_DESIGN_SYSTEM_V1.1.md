# DIDO — UX Design System v1.1

**App:** DIDO
**Version:** 1.1
**Date:** April 30, 2026
**Status:** Source of Truth — Design Layer (LOCKED — token values now match generated mockups)
**Parent Document:** `PRODUCT_SPECIFICATION_V1.md`
**Predecessor:** `UX_DESIGN_SYSTEM_V1.md` (v1.0, superseded — use this doc instead)
**Priority Order:** UX → Performance → Quality → Security
**Aesthetic anchor:** Kering Luce (structural language) + Cash App (tactility & motion)
**Stack:** Flutter 3.41.2, light + dark mode, French-primary
**Reference mockups:** Generated in Claude Design — see Section IX for screen-by-screen reference

---

## What changed in v1.1

This version reconciles the v1.0 spec against the actual mockups generated in Claude Design. Most of v1.0's structural rules survive unchanged. Token values are now locked at production-ready precision.

**Adopted from Claude Design (improvements over v1.0):**
- Typography scale simplified from 11 to 12 named tokens with cleaner intervals (32/28/24/20/17/15/13/12/11)
- Hero numbers fixed at 28px (was 36px) — tighter, more legible
- `fg-3` unified hex across light/dark for section-label consistency
- Single easing curve locked: `cubic-bezier(0.2, 0, 0, 1)`
- FAB moved from center-notch to bottom-right floating (doesn't occlude content)
- WhatsApp green explicitly documented as palette exception
- Two new components specified: Communication Action Bar, Attention Strip

**Pushed back on Claude Design (changes from its export):**
- `surface-1` light mode: changed from `#FFFFFF` (duplicate of `surface-0`) to `#FAFAFA` so cards have subtle elevation without shadow
- Input field font size: forced to **16px** (overrides body 15px) to prevent iOS auto-zoom on focus
- Tabular-nums explicitly required on `body-small-md` for stat-tile delta alignment

**Added since v1.0:**
- Customer Detail screen spec (Section 5.5) — the highest-leverage UX win, missing from v1.0
- Stats screen spec (Section 5.6) — date selector + top products + top clients
- Communication Action Bar component (Section 3.13)
- Attention Strip component (Section 3.14)

---

## How to read this document

This is the design source of truth for DIDO v1. It supersedes ad-hoc design decisions made during initial Flutter implementation. Where this document contradicts existing Flutter code, **this document wins** — refactor the code to match.

Organization:
1. Constitution (the rules that govern every decision)
2. Tokens (atomic values — LOCKED at production precision)
3. Components (reusable widgets, with Flutter implementation notes)
4. Patterns (how components combine)
5. Screens (full specs, including Customer Detail and Stats)
6. Motion language
7. Implementation guide (Flutter ThemeExtension structure)
8. What's deliberately NOT in v1
9. Reference mockups (screens generated in Claude Design)

---

# PART I — CONSTITUTION

The 10 rules that govern every design decision. Unchanged from v1.0 — they survived the mockup pass.

## Rule 1 — One thing per screen has the loudest voice

Every screen has exactly one element that grabs the eye first. Everything else is hierarchy below it.

- Home: today's revenue/profit numbers in tiles
- Orders/Products/Clients: the list itself
- Order detail: the order amount
- Customer detail: the customer's name + segment

If you cannot answer "what is the one loudest thing on this screen?" in one second, the screen is broken.

## Rule 2 — Typography establishes hierarchy, not color

Color is *signal*, not *structure*. Hierarchy comes from typography size, weight, and position. Black on white reads loudest because it has the most contrast.

If you find yourself coloring something to make it stand out, you're using color where typography should do the job.

## Rule 3 — Each color has exactly one job

The 6-color discipline (plus WhatsApp green as documented exception):

| Color | Job |
|---|---|
| Surface (white/dark) | Backgrounds and content surfaces |
| Structure (`fg-1` — pure black/white) | Headers, primary text, FAB, primary buttons, active states |
| Brand teal | Logo, splash, boutique avatar — max 1-2 occurrences per screen |
| Coral (attention) | AI states, alerts, "needs you" moments |
| Green (positive) | Profit, success, growth deltas, VIP segment |
| Red (destructive) | Delete, cancel, error |
| WhatsApp green | EXCEPTION — Customer Detail action bar only, brand integration |

**There is no 8th color.** No purple, no blue, no orange. If you need a new color, you're solving the wrong problem.

## Rule 4 — Whitespace is the canvas, not wasted space

Generous whitespace is not optional. It is the most important material in the system.

- Section gaps: 32px minimum
- Card internal padding: 16px minimum
- Between cards: 12px
- Top of screen to first element: 24px
- Empty space below content is correct, not a problem to solve

## Rule 5 — Components don't lie

A pill is a button. A rectangle is a tile. A circle is a status indicator. Don't use a pill shape for data display, a button color for a tag, or shadow on a tile to fake a card.

The shape is the affordance. Lying about the affordance is a usability bug.

## Rule 6 — One primary action per screen, max

If two buttons are equally weighted on a screen, you're forcing the user to choose without context. Pick the one action you want them to take. Make it visually loudest.

Exceptions: paired actions where both are equally valid (Confirm/Cancel in a modal). In those cases, the destructive option is the *less* prominent one.

## Rule 7 — Motion is functional, not decorative

Every animation answers a question: "what changed?" "did my tap register?" "where did this come from?" Animations don't exist to look cool.

- Page transitions: 250ms ease-out, no bounces
- Tap feedback: 80ms scale-down + haptic
- State changes (count-up): 400-600ms ease-out
- Single curve only: `cubic-bezier(0.2, 0, 0, 1)`

## Rule 8 — Information density follows context

- Dashboards (Home, Stats): dense. Many small tiles. Information-rich.
- Lists (Orders, Customers, Products): generous. Few items per screen. Each readable at a glance.
- Details (single order, customer, product): focused. One subject. Plenty of breathing room.
- Forms: paced. One question at a time, or grouped logically.

## Rule 9 — French is the primary language; design accommodates it

DIDO ships French-primary. French strings are 20-30% longer than English equivalents. Buttons, labels, and tiles must accommodate. **Never design at "English length" then truncate to French.** Design at French length first.

Arabic is deferred to v1.x. RTL is **not** a v1 design concern.

## Rule 10 — Performance is a design feature

Slow apps feel cheap. Skeleton screens, optimistic UI, and 60fps scrolling are part of the design — not the dev's afterthought.

- Every list uses skeleton loaders, not spinners
- Optimistic updates on every mutating action
- 60fps scroll is hard-required; if a screen drops frames, the design is wrong (too many shadows, images, computation)

## Rule 11 — Color logic by business meaning, not by direction (NEW IN V1.1)

Delta colors are determined by whether the metric direction is good or bad **for the business**, not by whether the number went up or down.

| Metric | Going up means | Color |
|---|---|---|
| Revenue, profit, orders, customers | Positive | Green |
| Returns, cancellations, refunds, stockouts | Negative | Red |
| Stock count | Neutral comparison | Gray |

Returns going down = green (fewer returns is good). Returns going up = red. Apply consistently.

---

# PART II — TOKENS (LOCKED v1.1)

These values are now production-precise and match the generated Claude Design mockups. Do not modify without updating this document.

## 2.1 Color

### Surface tokens

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `surface-0` | `#FFFFFF` | `#0A0A0A` | App page background, the bottom-most surface |
| `surface-1` | `#FAFAFA` | `#0A0A0A` | Cards, sheets, list containers — default raised surface |
| `surface-2` | `#F5F5F5` | `#1A1A1A` | Sunken inputs, subtle wells, neutral badge fills |
| `surface-3` | `#EEEEEE` | `#242424` | Hover/press well, one step deeper than `surface-2` |

### Foreground (text & structure) tokens

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `fg-1` | `#0A0A0A` | `#FAFAFA` | Primary text, headers, primary buttons, FAB, active tab/icon |
| `fg-2` | `#4A4A4A` | `#B8B8B8` | Secondary text, supporting copy |
| `fg-3` | `#8A8A8A` | `#8A8A8A` | Tertiary text — section labels, placeholders, muted timestamps. **Same value in both modes.** |
| `fg-4` | `#B8B8B8` | `#4A4A4A` | Disabled / faintest text and icons |

### Border tokens

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `border-1` | `#E5E5E5` | `rgba(255,255,255,0.08)` | Default 1px border on cards, inputs, dividers |
| `border-2` | `#D4D4D4` | `rgba(255,255,255,0.14)` | Stronger separator (rare use) |

### Brand tokens

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `brand-teal` | `#05687B` | `#2A8FA1` | Logo, splash, boutique avatar. Max 1-2 occurrences per screen. **Never** on buttons, tabs, or chips. |
| `brand-teal-tint-08` | `rgba(5,104,123,0.08)` | `rgba(42,143,161,0.14)` | Boutique avatar background tint, focused input ring fill |
| `brand-teal-tint-16` | `rgba(5,104,123,0.16)` | `rgba(42,143,161,0.24)` | Stronger teal tint (focus rings, emphasis) |

### Attention tokens (coral)

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `coral` | `#F4A78D` | `#E89B82` | Attention dot, alert strip border, "needs you" indicator |
| `coral-tint-12` | `rgba(244,167,141,0.18)` | `rgba(232,155,130,0.16)` | Coral background fill (attention strip, coral badges) |
| `coral-fg` | `#B45A3C` | `#F4B89F` | Coral text on coral tint background |

### Positive tokens (green)

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `green` | `#10B981` | `#15B981` | Profit numbers, success state, growth deltas, VIP segment |
| `green-tint-12` | `rgba(16,185,129,0.14)` | `rgba(21,185,129,0.18)` | Green background fill on positive badges |
| `green-fg` | `#047857` | `#34D399` | Green text on green tint background |

### Destructive tokens (red)

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `red` | `#DC2626` | `#E74848` | Delete actions, cancel, error, negative deltas |
| `red-tint-12` | `rgba(220,38,38,0.12)` | `rgba(231,72,72,0.16)` | Red background fill on destructive badges |
| `red-fg` | `#B91C1C` | `#F87171` | Red text on red tint background |

### Special tokens

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `scrim` | `rgba(10,10,10,0.5)` | `rgba(0,0,0,0.6)` | Modal/sheet overlay |
| `whatsapp-green` | `#25D366` | `#25D366` | EXCEPTION — Customer Detail action bar only |

### Color rules (unchanged from v1.0)

**DO:**
- Use `brand-teal` only for logo, splash, boutique avatar
- Use `fg-1` for all body text and headings — black is the default
- Use `green` only on profit/growth/positive-business-outcome metrics
- Use `coral` only when the user must take action
- Use `red` only on actually destructive actions

**DON'T:**
- Don't use teal for primary buttons (use `fg-1`)
- Don't use teal for active nav state (use `fg-1`)
- Don't use teal for chips, tags, category labels
- Don't introduce a new color outside the 6+1 palette

## 2.2 Typography

### Font stack

```
Primary: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif
Numbers: same Inter, with font-feature-settings: "tnum" (tabular-nums)
```

**French diacritics:** Inter handles them well, no workaround needed.
**Arabic (deferred to v1.x):** when added, pair with Tajawal or IBM Plex Sans Arabic.

### Type scale (LOCKED)

| Token | Size | Line-height | Weight | Letter-spacing | Usage |
|---|---|---|---|---|---|
| `display` | 32px | 36px | 700 | -0.02em | Top-of-screen "Aujourd'hui" greeting; large screen headlines |
| `h1` | 28px | 32px | 700 | -0.02em | Screen titles (Commandes, Clients, Produits, Stats) |
| `h2` | 24px | 28px | 700 | -0.02em | Section headlines, large-number tile values |
| `h3` | 20px | 24px | 600 | 0 | Sheet titles, customer detail name |
| `h4` | 17px | 22px | 600 | 0 | Card titles, list-item primary line |
| `body` | 15px | 22px | 400 | 0 | Default body copy, list-item secondary line |
| `body-md` | 15px | 22px | 500 | 0 | Emphasized body, list-item amount |
| `body-small` | 13px | 18px | 400 | 0 | Tile delta line, helper text, timestamp |
| `body-small-md` | 13px | 18px | 500 | 0 | Tile delta value (positive/negative tone). **Tabular nums.** |
| `label` | 11px | 14px | 500 | 0.5px | UPPERCASE section labels above lists/tiles. Always `fg-3`. |
| `number` | 28px | 32px | 700 | -0.02em | Big numbers in tiles. **Tabular nums.** Auto-shrinks to 24px or 22px on overflow. |
| `number-lg` | 24px | 28px | 700 | -0.02em | Order total, hero numerics. **Tabular nums.** |
| `button` | 15px | 20px | 500 | 0 | Primary, secondary, text button labels |
| `tab` | 15px | 20px | 500 | 0 | Tab strip labels |
| `tab-pill` | 12px | 16px | 500 | 0 | Badge / segment-pill text |
| `caption` | 12px | 16px | 400 | 0 | Tertiary timestamp, secondary metadata |
| `input` | **16px** | 22px | 400 | 0 | **Inputs only — 16px to prevent iOS auto-zoom on focus.** |

### Type style rules

**Hero numbers:** `number` token, tabular figures required, auto-shrinks if string overflows tile width.

**Module titles:** `h1` (28px / 700). Always sentence case, never uppercase. Top-left of screen.

**Section labels** (e.g., "VUE D'ENSEMBLE", "COMMANDES RÉCENTES"): `label` token, UPPERCASE, `letter-spacing: 0.5px`, color `fg-3`.

**Status pills:** `tab-pill` token, padded 3px vertical / 8px horizontal, `radius-chip` (4px). Not pill-shaped.

**No emoji in headings or section labels.** Emoji belong only in user-generated content (customer names, product names) — never in system copy.

## 2.3 Spacing

Strict 4px grid.

| Token | Value | Common use |
|---|---|---|
| `space-1` | 4px | Tight stacking within a label |
| `space-2` | 8px | Label-to-value pairs in cards |
| `space-3` | 12px | Between cards in a list |
| `space-4` | 16px | Card internal padding, screen edge padding |
| `space-6` | 24px | Top of screen to first element, section gaps within content |
| `space-8` | 32px | Between major sections |
| `space-12` | 48px | Empty-state vertical centering |

### Semantic aliases

| Alias | Value |
|---|---|
| `screen-edge` | 16px |
| `card-padding` | 16px |
| `section-gap` | 32px |

## 2.4 Radius

| Token | Value | Used on |
|---|---|---|
| `radius-chip` | 4px | Status badges, segment pills |
| `radius-input` | 8px | Inputs, buttons, product thumbnails, compact stat tiles |
| `radius-tile` | 8px | Dashboard tiles |
| `radius-card` | 12px | Cards, list-item containers, identity blocks |
| `radius-sheet` | 16px | Bottom sheet top corners, hero tiles |
| `radius-full` | 9999px | Avatars, FAB, communication action circles |

**Radius rules:**
- Buttons use `radius-input` (8px), **not pill shape**
- Status badges use `radius-chip` (4px)
- Avatars and FAB use `radius-full`
- Bottom sheets: `radius-sheet` on top corners only

## 2.5 Elevation & shadow

| Token | Offset | Blur | Color (light) | Color (dark) | Used on |
|---|---|---|---|---|---|
| `shadow-none` | — | — | — | — | **Default.** Cards and tiles use this. |
| `shadow-fab` | 0 4px | 12px | `rgba(10,10,10,0.12)` | `rgba(0,0,0,0.5)` | FAB only |

Cards use 1px borders + spacing. **No shadows on list items, tiles, badges, inputs, buttons.** Only the FAB has elevation.

## 2.6 Motion

Single curve: `cubic-bezier(0.2, 0, 0, 1)` (Apple-style ease-out). No bounces, no springs.

| Token | Value | Usage |
|---|---|---|
| `dur-tap` | 80ms | Press feedback (scale 1 → 0.98 + light haptic) |
| `dur-fast` | 120ms | Color/opacity state changes (focus ring fade) |
| `dur-base` | 250ms | Standard view/screen transitions, tab strip underline slide |
| `dur-sheet` | 320ms | Bottom sheet present/dismiss |

---

# PART III — COMPONENTS

## 3.1 Button — Primary

| Property | Value |
|---|---|
| Background | `fg-1` |
| Text color | `surface-0` |
| Border | none |
| Radius | `radius-input` (8px) |
| Padding | 14px vertical / 20px horizontal |
| Typography | `button` |
| Min height | 48px |
| **States** | Default: opacity 1<br>Pressed: scale(0.98), opacity 0.92, `dur-tap`<br>Disabled: bg `fg-4`, text `surface-0`<br>Focus: 2px outer ring `brand-teal-tint-16` |

**Rules:** Maximum **one** primary button visible per screen at any time. Never teal — black is the primary action color.

## 3.2 Button — Secondary (Outline)

| Property | Value |
|---|---|
| Background | `surface-1` |
| Text color | `fg-1` |
| Border | 1px solid `border-1` |
| Radius | `radius-input` (8px) |
| Padding | 14px / 20px |
| Typography | `button` |
| Min height | 48px |
| **States** | Default: as above<br>Pressed: bg `surface-2`, scale(0.98), `dur-tap`<br>Disabled: text `fg-4`, border `border-1`<br>Focus: 2px outer ring `brand-teal-tint-16` |

## 3.3 Button — Text

| Property | Value |
|---|---|
| Background | transparent |
| Text color | `fg-1` |
| Padding | 10px / 12px |
| Typography | `button` (or `body-small-md` for inline links) |
| **States** | Default: opacity 1<br>Pressed: opacity 0.6, `dur-tap`<br>Disabled: text `fg-4`<br>Focus: underline 1px |

## 3.4 Tile (dashboard primitive)

| Property | Value |
|---|---|
| Background | `surface-1` |
| Border | 1px solid `border-1` |
| Radius | `radius-tile` (8px) |
| Padding | 16px |
| Min height | 104px |
| Label | `label` token, color `fg-3`, top-left |
| Value | `number` token, color `fg-1`, **right-aligned**, tabular nums, auto-shrinks to 24/22px on overflow |
| Delta | `body-small-md`, right-aligned, tabular nums, color by Rule 11 |
| Attention dot | 8px circle, `coral`, top-right, 12px inset |
| **States** | Default: as above<br>Pressed: bg `surface-2`, `dur-tap` |

**Variants:**
- **Single tile** (full-width): one hero metric
- **Half tile** (2-column grid): paired metrics

## 3.5 List Item

| Property | Value |
|---|---|
| Background | `surface-1` |
| Border | bottom 1px `border-1` (none on last row) |
| Padding | 14px vertical / 16px horizontal |
| Min height | 64px |
| **Avatar (initial variant)** | 40px circle, bg `brand-teal-tint-08`, text `brand-teal`, weight 700, 15px |
| **Thumbnail variant** | 40×40px, `radius-input` (8px), object-fit cover |
| Primary line | `h4` (17px / 600), color `fg-1` |
| Secondary line | `body-small`, color `fg-3` |
| Tertiary line (`sub2`) | `caption`, color `fg-3` |
| Amount | `body-md`, color `fg-1`, tabular nums, right-aligned |
| Chevron | 16px, color `fg-3` |
| **States** | Default: as above<br>Pressed: bg `surface-2`, `dur-tap` |

**Rules:**
- Maximum 4 data points per row
- Status badge sits below the secondary line, on its own row, left-aligned
- For Products, use thumbnail variant. For Customers/Orders, use initial variant.

## 3.6 Status Badge

| Property | Value |
|---|---|
| Border | none |
| Radius | `radius-chip` (4px) |
| Padding | 3px / 8px |
| Typography | `tab-pill` (12px / 500) |
| **Variants** | Neutral: bg `surface-2`, text `fg-2`<br>Teal: bg `brand-teal-tint-08`, text `brand-teal`<br>Coral: bg `coral-tint-12`, text `coral-fg`<br>Green: bg `green-tint-12`, text `green-fg`<br>Red: bg `red-tint-12`, text `red-fg`<br>Solid: bg `fg-1`, text `surface-0` |

## 3.7 Tab Strip

| Property | Value |
|---|---|
| Background | `surface-0` |
| Border | bottom 1px `border-1` |
| Padding | 0 / 16px (inline gap 24px between tabs) |
| Tab padding | 14px vertical / 0 |
| Typography | `tab` |
| Active text | `fg-1` |
| Inactive text | `fg-3` |
| Active indicator | 2px solid `fg-1` underline at bottom of tab |
| Transition | underline slide `dur-base` ease-out |
| **States** | Pressed: text `fg-1`, `dur-tap` |

## 3.8 Input Field

| Property | Value |
|---|---|
| Background (default) | `surface-2` |
| Border (default) | none |
| Border (focus) | 1.5px solid `brand-teal` |
| Radius | `radius-input` (8px) |
| Padding | 14px / 14px |
| Min height | 48px |
| Label | `label` token, color `fg-3`, 6px gap above field |
| **Input typography** | **`input` token (16px / 400)** — overrides body, prevents iOS auto-zoom |
| Placeholder color | `fg-3` |
| Suffix typography | `body-md`, color `fg-3` |
| **States** | Default: as above<br>Focus: border `brand-teal`, bg `surface-1`, `dur-fast`<br>Disabled: bg `surface-2`, text `fg-4`<br>Error: border 1.5px `red`, helper text `red-fg` |

## 3.9 FAB

| Property | Value |
|---|---|
| Size | 56×56px |
| Background | `fg-1` |
| Icon color | `surface-0` |
| Icon size | 26px, stroke 2 |
| Border | none |
| Radius | `radius-full` |
| Shadow | `shadow-fab` |
| **Position** | absolute, right 20px, bottom 96px (16px clearance above bottom nav) |
| **States** | Default: as above<br>Pressed: scale(0.96), `dur-tap`<br>Disabled: bg `fg-4`, no shadow |

**Rules:**
- The FAB is bottom-right floating, **not center-notched in the bottom nav**
- FAB action varies by screen context (Home → quick log sale, Orders → new order, Products → add product, Customers → new customer)
- Icon: always `+` (universal "add"), never decorative

## 3.10 Bottom Navigation

| Property | Value |
|---|---|
| Background | `surface-1` |
| Border | top 1px `border-1` |
| Height | 64px |
| Padding | 8px / 0 |
| **Tabs** | **5 (Accueil, Commandes, Produits, Clients, Stats)** — equal flex |
| Icon size | 22px |
| Active icon color | `fg-1` |
| Active label color | `fg-1` |
| Inactive icon/label color | `fg-3` |
| Label typography | `tab-pill` (12px / 500) |
| **Center FAB notch** | **NONE — FAB floats bottom-right** |
| **States** | Pressed: opacity 0.6, `dur-tap` |

**Rules:**
- Active state communicated via color only (no background fill, no underline, no chip)
- Tab order is fixed; don't reshuffle
- "Plus" / settings access is via tap on top-right boutique-user avatar, **not** in bottom nav

## 3.11 Boutique Switcher Chip

| Property | Value |
|---|---|
| Background | `surface-1` |
| Border | 1px solid `border-1` |
| Radius | `radius-input` (8px) |
| Padding | 6px / 10px |
| Avatar | 24px circle, bg `brand-teal`, text `surface-0`, weight 700, 11px |
| Name | `body-md` (15px / 500), color `fg-1` |
| Chevron | 14px chevron-down, color `fg-3` |
| **States** | Default: as above<br>Pressed: bg `surface-2`, `dur-tap` |

**Rules:**
- Top-left of every screen header (per V1 spec — "always visible")
- Tap → opens boutique switcher bottom sheet
- The avatar inside the chip is the ONE place teal earns its place per screen

## 3.12 Bottom Sheet

| Property | Value |
|---|---|
| Background | `surface-1` |
| Border | top 1px `border-1` |
| Radius | `radius-sheet` (16px) top-left + top-right; bottom 0 |
| Padding | 16px / 16px / 24px / 16px (top right bottom left) |
| Drag handle | 36×4px pill, `border-2`, 8px from top, centered |
| Title | `h3` (20px / 700) |
| Action row | 14px vertical / 4px horizontal padding |
| Action label | `button` token |
| Destructive label | color `red` |
| Scrim | `scrim` |
| **Motion** | Enter: translateY 100% → 0, opacity 0 → 1, `dur-sheet`<br>Exit: reverse, `dur-sheet` |

**Rules:**
- Default disclosure pattern. AlertDialog reserved for destructive confirmations only.
- Sheet height adapts to content. Never fixed-height with internal scroll.

## 3.13 Communication Action Bar (Customer Detail) — NEW IN V1.1

The killer UX element for Customer Detail. Surfaces the daily action: messaging customers.

| Property | Value |
|---|---|
| Background | `surface-1` |
| Border | top 1px `border-1` |
| Position | absolute, full width, bottom = bottom-nav height (64px) |
| Padding | 12px / 16px |
| Action button size | 44×44px |
| Action button radius | `radius-full` |
| Icon size | 20px, stroke 2, color `surface-0` |
| **Phone button** | bg `fg-1` |
| **WhatsApp button** | bg `whatsapp-green` (`#25D366`) — palette exception |
| **SMS button** | bg `fg-1` |
| **Note FAB** | 44×44px, bg `fg-1`, icon `surface-0`, right-aligned (separated from action trio) |
| **States** | Default: as above<br>Pressed: scale(0.96), `dur-tap` |

**Rules:**
- Three communication circles (Phone / WhatsApp / SMS) are centered horizontally OR left-aligned with the Note FAB right-aligned
- Tap WhatsApp → `wa.me/+216...?text=` deep link with optional pre-filled message
- Tap Phone → `tel:` URI
- Tap SMS → native SMS app with phone pre-filled
- Tap Note → open bottom sheet to log a manual interaction

## 3.14 Attention Strip (Coral Alert) — NEW IN V1.1

The coral banner on Home (e.g., "4 clients en attente de paiement").

| Property | Value |
|---|---|
| Background | `coral-tint-12` |
| Border | none |
| Radius | `radius-card` (12px) |
| Padding | 12px / 16px |
| Dot indicator | 8px circle, `coral`, left of text |
| Body | `body-md`, color `fg-1` |
| Action label | `button` token, color `coral-fg`, right-aligned |
| **States** | Default: as above<br>Pressed: opacity 0.85, `dur-tap` |

**Rules:**
- Used for system-driven attention only (not AI suggestions in v1)
- Copy is direct: "4 clients en attente de paiement", not "DIDO suggests..."
- Dismissable by tapping → marks as seen for the day
- Never more than ONE attention strip visible at a time on a given screen

## 3.15 Empty State

| Property | Value |
|---|---|
| Layout | Vertical center within available space |
| Icon | 48px, color `fg-3`, line-style |
| Title | `h4` (17px / 600), color `fg-1`, single line |
| Description | `body-small`, color `fg-2`, max 2 lines, French |
| CTA | Primary button |
| Spacing | 16px between icon and title, 8px title to description, 32px description to CTA |

**Examples:**
| Screen | Title | Description | CTA |
|---|---|---|---|
| Home (no orders) | "Pas encore de ventes" | "Logue ta première vente pour suivre tes revenus." | "Logue une vente" |
| Products | "Aucun produit" | "Ajoute ton premier produit pour commencer." | "Ajouter un produit" |
| Customers | "Aucun client" | "Tes clients apparaîtront ici après ta première vente." | (none — directs to Orders) |
| Orders | "Aucune commande" | "Tu n'as pas encore de commande. Commence par en créer une." | "Nouvelle commande" |

## 3.16 Skeleton Loader

| Property | Value |
|---|---|
| Background | gradient `surface-2` → `surface-1` |
| Animation | 1.5s linear horizontal sweep, infinite |
| Items per list | 4-5 (enough to fill viewport) |
| Disappear | fade out 150ms + fade in real content 150ms, staggered 30ms per item |

**Rules:**
- Never use `CircularProgressIndicator` for list/screen loads
- Spinners reserved for: button loading states, form submissions, mid-flow operations

---

# PART IV — PATTERNS

## 4.1 Dashboard pattern (Home, Stats)

Dense, scannable, information-rich.

**Structure:**
1. Header: boutique switcher chip (left) + user avatar (right)
2. Title (`h1`)
3. Optional attention strip (coral)
4. Section label "VUE D'ENSEMBLE"
5. Tile grid (2x2 typical)
6. Section label "COMMANDES RÉCENTES" (or similar)
7. List preview (3-5 items)
8. "Voir tout >" text button
9. Bottom nav + floating FAB

## 4.2 List pattern (Orders, Customers, Products)

Generous, scannable.

**Structure:**
1. Header: boutique switcher (left) + user avatar (right)
2. Title (`h1`)
3. Tab strip (filter sub-views)
4. Search input (full-width)
5. Optional summary bar
6. List
7. Bottom nav + FAB (bottom-right)

## 4.3 Detail pattern (Order, Customer, Product detail)

Focused on one subject.

**Structure:**
1. Header: back arrow (left) + actions (right) + module avatar
2. Identity block (avatar + name + segment/status)
3. Primary metric block (large, prominent)
4. Sectioned content with `label` section labels
5. Communication action bar (Customer Detail only)
6. Bottom nav remains

## 4.4 Form pattern

Paced, clear, forgiving.

**Structure:**
1. Header: cancel (left) + title + save (right) OR back arrow + title only
2. Grouped sections with `label` section labels above
3. Each input on its own row
4. Inline validation: error below input in `red-fg` `body-small`
5. Footer: full-width primary button

## 4.5 Destructive confirmation

The **only** time a centered modal AlertDialog is appropriate.

- Title: action-named ("Supprimer ce produit ?")
- Description: explains consequence
- Two buttons: Cancel (secondary, left) + Confirm (destructive `red`, right)
- Tap on backdrop = cancel

---

# PART V — SCREEN DESIGNS

## 5.1 Home screen

Reference: see Section IX, screen 1.

**Anatomy:**
1. Header — boutique chip (top-left) + user avatar (top-right)
2. Title "Aujourd'hui" — `h1`
3. Attention strip (coral) — IF actionable items exist (e.g., "4 clients en attente de paiement")
4. Section label "VUE D'ENSEMBLE"
5. 2x2 tile grid:
   - **COMMANDES DU JOUR** — count + delta vs yesterday
   - **BÉNÉFICE DU MOIS** — value + delta vs last month (green for positive)
   - **À RELANCER** — count + coral attention dot top-right
   - **STOCK FAIBLE** — count
6. Section label "COMMANDES RÉCENTES"
7. List preview: 3-5 most recent orders
8. "Voir tout >" text button
9. Bottom nav + FAB (bottom-right, opens Quick Log Sale sheet)

**Empty state (zero orders ever):** Replace tile grid + recent list with empty-state CTA per 3.15.

## 5.2 Orders screen (list)

Reference: see Section IX, screen 2.

**Anatomy:**
1. Header — boutique chip + user avatar
2. Title "Commandes"
3. Tab strip: **TOUTES / EN ATTENTE / LIVRÉES / RETOURS**
4. (Optional) summary bar: "X commandes · Y TND total"
5. List — order list items with status badge
6. Bottom nav + FAB (new order)

**List item content:**
- Avatar (initial variant): customer initial
- Primary: customer name (`h4`)
- Secondary: city · product summary
- Tertiary (below status badge): status pill + relative time
- Amount: order total in TND, right-aligned

## 5.3 Products screen (list)

Reference: see Section IX, screen 3.

**Anatomy:**
1. Header — boutique chip + user avatar
2. Title "Produits"
3. Section label "CATALOGUE · X ARTICLES"
4. List — product list items with **thumbnail variant** (40×40, `radius-input`)
5. Bottom nav + FAB (add product)

**List item content:**
- Thumbnail (40×40 square)
- Primary: product name
- Secondary: variant info / size range · stock count ("12 en stock")
- Amount: price in TND, right-aligned

## 5.4 Clients screen (list)

Reference: see Section IX, screen 5.

**Anatomy:**
1. Header — boutique chip + user avatar
2. Title "Clients"
3. Tab strip: **TOUS / VIP / LOYAUX / À RISQUE / NOUVEAUX**
4. Search input "Nom, téléphone..."
5. Section label "X CLIENTS"
6. List — customer list items
7. Bottom nav + FAB (new customer — rare; usually customers come from orders)

**List item content:**
- Avatar (initial variant)
- Primary: customer name
- Secondary: city
- Tertiary: "Dernière commande il y a X jours"
- Segment badge: VIP (green) / Loyal (neutral) / À risque (coral) / Nouveau (solid)
- Amount: total spent in TND
- Sub-amount: "X cmd" (orders count)

## 5.5 Customer Detail screen — NEW IN V1.1

The killer screen. The highest-leverage UX win. Reference: Luce's "Oliver Jia Hao Li" detail screen.

**Anatomy:**

```
┌──────────────────────────────────────────────┐
│  ← Modifier                              [👤]│   ← Header (back + edit + boutique avatar)
│                                              │
│  ┌────┐                                      │
│  │ YB │                                      │   ← 56px circle avatar (initial variant)
│  └────┘                                      │
│  Yasmine Ben Salah                           │   ← h3 (20px / 700)
│  [VIP] [Active]                              │   ← Segment + status badges
│                                              │
│  📞 +216 12 345 678   [Copier]               │   ← Phone + copy button
│  📍 La Marsa, Ben Arous                      │   ← City
│                                              │
│  ┌──────────┬──────────┬──────────┐          │
│  │TOTAL     │COMMANDES │DERNIÈRE  │          │   ← 3 mini-tiles in row
│  │DÉPENSÉ   │          │COMMANDE  │          │
│  │3 480 TND │    12    │  il y a  │          │
│  │          │          │   2j     │          │
│  └──────────┴──────────┴──────────┘          │
│                                              │
│  ACHATS    NOTES                             │   ← Tab strip
│  ────                                        │
│                                              │
│  ┌─────────────────────────────────────────┐ │
│  │ Sac cuir noir, T.M     1 240 TND        │ │   ← Recent purchases (compact)
│  │ il y a 12 min                           │ │
│  └─────────────────────────────────────────┘ │
│  ┌─────────────────────────────────────────┐ │
│  │ Sneakers blanches      320 TND          │ │
│  │ il y a 5 jours                          │ │
│  └─────────────────────────────────────────┘ │
│                                              │
│  Voir toutes les commandes >                 │
│                                              │
│                                              │
│        [📞]  [💬]  [📩]              [+]    │   ← Communication Action Bar
│        Phone  WApp  SMS              Note    │   ← (component 3.13)
│  [Accueil][Commandes][Produits][Clients][Stats]
└──────────────────────────────────────────────┘
```

**Detailed spec:**

**Header:**
- Back arrow (left), `Modifier` text button (right edge), boutique avatar after that
- 16px horizontal padding

**Identity block:**
- 56px circle avatar (initial variant — `brand-teal-tint-08` bg, `brand-teal` text, weight 700, 22px)
- 16px gap below avatar
- Customer name in `h3` (20px / 700)
- 4px gap
- Row of badges: segment + active status (use `Status Badge` component variants)
- 12px gap
- Phone with `Copier` text button (tap → copies to clipboard + light haptic)
- 4px gap
- City with location icon

**Stats row:**
- 3-column grid, `space-2` (8px) gap
- Each cell: `surface-2` background, `radius-input` (8px), 12px padding
- Label `label` token uppercase, value `number-lg` (24px / 700) tabular nums
- Cells: TOTAL DÉPENSÉ / COMMANDES / DERNIÈRE COMMANDE

**Tab strip:**
- ACHATS / NOTES (NOTES tab uses customer's notes field from V1 spec)

**Purchases list:**
- Compact list items (smaller than main list pattern — 56px row)
- Product name + amount + relative time

**Communication Action Bar:**
- See component 3.13
- Sits above the bottom nav, full-width
- 3 circles centered: Phone (black) / WhatsApp (#25D366) / SMS (black)
- "+" Note FAB at right edge

**Tap behaviors:**
- Phone tile → opens `tel:` URI
- WhatsApp tile → opens `https://wa.me/+216XXXXXXXX` (no pre-filled message in v1; v1.x can add templates)
- SMS tile → opens `sms:` URI
- Note FAB → bottom sheet with textarea, "Enregistrer" primary button

## 5.6 Stats screen — UPDATED IN V1.1

Reference: see Section IX, screen 4 (with the V1.1 fixes applied).

**Anatomy:**

```
┌──────────────────────────────────────────┐
│  [boutique chip]                  [👤]   │
│                                          │
│  Stats                                   │
│                                          │
│  📅 Ce mois-ci  ▾                        │   ← Date selector (tap → bottom sheet)
│                                          │
│  ┌─────────────┬──────────────────┐     │
│  │CHIFFRE      │BÉNÉFICE          │     │
│  │D'AFFAIRES   │                  │     │
│  │ 12 480 TND  │   3 240 TND      │     │
│  │ +18% vs avr │   +12% vs avr    │     │
│  └─────────────┴──────────────────┘     │
│  ┌─────────────┬──────────────────┐     │
│  │COMMANDES    │RETOURS           │     │
│  │             │                  │     │
│  │     148     │       6          │     │
│  │  +22 vs avr │   −2 vs avr (✓)  │     │   ← Note: -2 in green (fewer returns = good)
│  └─────────────┴──────────────────┘     │
│                                          │
│  MEILLEURS PRODUITS                      │
│                                          │
│  [thumbnail] Sac cuir noir               │
│              42 vendus · 41 200 TND      │
│  [thumbnail] Foulard soie                │
│              31 vendus · 8 060 TND       │
│  ...                                     │
│  Voir tous les produits >                │
│                                          │
│  MEILLEURS CLIENTS                       │
│                                          │
│  [avatar] Yasmine Ben Salah              │
│           12 cmd · 3 480 TND             │
│  [avatar] Mohamed Karoui                 │
│           6 cmd · 1 120 TND              │
│  ...                                     │
│  Voir tous les clients >                 │
│                                          │
│  [bottom nav]                            │
└──────────────────────────────────────────┘
```

**Date selector:**
- Style: small inline button with calendar icon + label + chevron-down
- Default: "Ce mois-ci"
- Tap → bottom sheet with options: Aujourd'hui / Cette semaine / Ce mois-ci / Personnalisé
- Selected option in sheet: bold + checkmark, others in `fg-2`

**Tile grid (2x2):**
- Long numbers (e.g., "12 480 TND") auto-shrink number font from 28px → 24px → 22px
- Each tile shows label (top-left), value (right-aligned), delta below value
- **Delta color logic per Rule 11** (NEW):
  - Revenue/profit/orders going up = green
  - Returns/refunds going down = green
  - Returns/refunds going up = red

**Top products section:**
- Section label "MEILLEURS PRODUITS"
- Product list items (thumbnail variant, 40×40)
- Primary: product name
- Secondary: "X vendus · Y TND" (units sold + revenue)
- Up to 5 items
- "Voir tous les produits >" text button at bottom

**Top customers section:**
- Section label "MEILLEURS CLIENTS"
- Customer list items (initial variant)
- Primary: customer name
- Secondary: "X cmd · Y TND"
- Up to 5 items
- "Voir tous les clients >"

**Bottom nav stays visible.** No FAB on Stats screen (no primary action — view-only).

## 5.7 Refactor checklists for screens NOT redesigned

These screens get token swap + minor structural fixes, not full redesigns:

**Order Detail:** apply detail pattern (4.3), use `number-lg` for total, use status timeline list, add "Générer Facture" + "Générer BL" actions per V1 spec section 15.

**Product Detail:** swipeable photos at top, identity block, pricing breakdown, stock movements timeline (per V1 spec section 12). Use detail pattern (4.3).

**Add Product / Edit Product:** form pattern (4.4), grouped sections (Information / Prix et stock / Photos), full-width primary button at bottom.

**Quick Log Sale (sheet from FAB on Home):** form pattern in a bottom sheet, customer search at top with auto-complete, multi-product picker, profit calculator inline.

**Settings:** form pattern, grouped sections, each setting on its own row.

---

# PART VI — MOTION LANGUAGE

## 6.1 Principles (unchanged from v1.0)

- Functional, not decorative
- Fast — under 250ms for almost everything
- Single curve: `cubic-bezier(0.2, 0, 0, 1)`
- Respect `MediaQuery.disableAnimations`

## 6.2 Page transitions

| Pattern | Spec |
|---|---|
| Stack push | Slide horizontal, 250ms, new page from right (LTR), old page parallax to -30% |
| Stack pop | Reverse |
| Tab switch (bottom nav) | Instant. No animation. |
| Sheet present | translateY 100% → 0 + scrim fade in, `dur-sheet` (320ms) |
| Modal dialog | Scale 0.92 → 1 + opacity 0 → 1, `dur-base` (250ms) |

## 6.3 Tap feedback

```
On tap-down:
  scale 1 → 0.98 over dur-tap (80ms) ease-out
  HapticFeedback.lightImpact() (iOS) / HapticFeedback.selectionClick() (Android)

On tap-up:
  scale 0.98 → 1 over 120ms ease-out
  trigger action

On tap-cancel:
  scale 0.98 → 1 over 120ms ease-out
  no action
```

**Apply to:** buttons, cards (when tappable), list items, FAB, tabs.

**Disable Material InkWell ripple** — use scale + haptic instead. Material ripples feel Android-default; scale feedback feels Apple-tier.

## 6.4 Number count-up

When a key number changes (revenue increases after logging a sale):

- Duration: 600ms ease-out
- Numerals interpolate smoothly
- Tabular figures required
- Currency suffix doesn't animate
- Fires only on data change, not on screen entry

**Where used:** Home tile values, profit numbers, goal progress.

## 6.5 Skeleton loaders, page entrance, haptics, success/error

(All unchanged from v1.0 — reference Section VI in v1.0 doc for full specs)

---

# PART VII — IMPLEMENTATION GUIDE

## 7.1 Flutter ThemeExtension structure

```
lib/core/theme/
├── app_colors.dart           // ThemeExtension<AppColors> — light + dark
├── app_typography.dart       // ThemeExtension<AppTypography> — TextStyle definitions
├── app_spacing.dart           // const class with token values
├── app_radius.dart            // const class with token values
├── app_shadows.dart           // ThemeExtension<AppShadows>
├── app_motion.dart            // const class with Durations + Curves
├── app_theme.dart             // ThemeData composition (light + dark)
└── app_theme_extension.dart  // BuildContext extension for ergonomic access
```

## 7.2 Token file pattern (reference)

```dart
// app_colors.dart — fragment
class AppColors extends ThemeExtension<AppColors> {
  // Surface
  final Color surface0;
  final Color surface1;
  final Color surface2;
  final Color surface3;

  // Foreground
  final Color fg1;
  final Color fg2;
  final Color fg3;
  final Color fg4;

  // Borders
  final Color border1;
  final Color border2;

  // Brand
  final Color brandTeal;
  final Color brandTealTint08;
  final Color brandTealTint16;

  // Coral
  final Color coral;
  final Color coralTint12;
  final Color coralFg;

  // Green
  final Color green;
  final Color greenTint12;
  final Color greenFg;

  // Red
  final Color red;
  final Color redTint12;
  final Color redFg;

  // Special
  final Color scrim;
  final Color whatsappGreen;

  const AppColors({...});

  static const light = AppColors(
    surface0: Color(0xFFFFFFFF),
    surface1: Color(0xFFFAFAFA),  // NOTE: pushed back from Claude Design's #FFFFFF
    surface2: Color(0xFFF5F5F5),
    surface3: Color(0xFFEEEEEE),
    fg1: Color(0xFF0A0A0A),
    fg2: Color(0xFF4A4A4A),
    fg3: Color(0xFF8A8A8A),
    fg4: Color(0xFFB8B8B8),
    border1: Color(0xFFE5E5E5),
    border2: Color(0xFFD4D4D4),
    brandTeal: Color(0xFF05687B),
    brandTealTint08: Color(0x14056877B),  // 8% opacity
    brandTealTint16: Color(0x29056877B),  // 16% opacity
    coral: Color(0xFFF4A78D),
    coralTint12: Color(0x2EF4A78D),       // 18% opacity
    coralFg: Color(0xFFB45A3C),
    green: Color(0xFF10B981),
    greenTint12: Color(0x2410B981),       // 14% opacity
    greenFg: Color(0xFF047857),
    red: Color(0xFFDC2626),
    redTint12: Color(0x1FDC2626),         // 12% opacity
    redFg: Color(0xFFB91C1C),
    scrim: Color(0x800A0A0A),             // 50% opacity
    whatsappGreen: Color(0xFF25D366),
  );

  static const dark = AppColors(
    surface0: Color(0xFF0A0A0A),
    surface1: Color(0xFF0A0A0A),
    surface2: Color(0xFF1A1A1A),
    surface3: Color(0xFF242424),
    fg1: Color(0xFFFAFAFA),
    fg2: Color(0xFFB8B8B8),
    fg3: Color(0xFF8A8A8A),  // SAME as light
    fg4: Color(0xFF4A4A4A),
    border1: Color(0x14FFFFFF),
    border2: Color(0x24FFFFFF),
    brandTeal: Color(0xFF2A8FA1),
    // ... etc per V1.1 token table dark column
  );

  @override AppColors copyWith({...}) => AppColors(...);
  @override AppColors lerp(ThemeExtension<AppColors>? other, double t) { ... }
}
```

## 7.3 BuildContext extension

Reuse the existing `AppThemeX` extension pattern from the codebase. Add accessors:

```dart
extension AppThemeX on BuildContext {
  AppColors get colors => Theme.of(this).extension<AppColors>()!;
  AppTypography get typography => Theme.of(this).extension<AppTypography>()!;
  AppSpacing get spacing => AppSpacing();  // const class
  AppRadius get radius => AppRadius();
  AppShadows get shadows => Theme.of(this).extension<AppShadows>()!;
  AppMotion get motion => AppMotion();
}
```

Usage:
```dart
Container(
  padding: EdgeInsets.all(context.spacing.s4),  // 16px
  decoration: BoxDecoration(
    color: context.colors.surface1,
    border: Border.all(color: context.colors.border1),
    borderRadius: BorderRadius.circular(context.radius.tile),
  ),
  child: Text(
    'Aujourd\'hui',
    style: context.typography.h1.copyWith(color: context.colors.fg1),
  ),
)
```

## 7.4 Refactor sequence (suggested order)

1. **Tokens** (1-2 days): update `app_colors.dart`, `app_typography.dart`, etc. to v1.1 values
2. **Components** (2-3 days): build/refactor reusable widgets per Part III
3. **Home screen** (1-2 days): apply Section 5.1
4. **Orders screen** (1 day): apply Section 5.2
5. **Products screen** (1 day): apply Section 5.3 (don't forget thumbnails)
6. **Clients screen** (1 day): apply Section 5.4 (with segment badges + tab strip)
7. **Customer Detail** (2 days): the new screen, Section 5.5 — **highest UX value**
8. **Stats screen** (1-2 days): rebuild per Section 5.6 with date selector + top products + top clients
9. **AI Studio screen — delete from build** (30 min): hide behind feature flag
10. **Motion polish pass** (1-2 days): tap feedback, count-ups, skeleton loaders, haptics

Total: ~12-15 days of focused Flutter work.

## 7.5 Cursor prompts (reference)

**Token file:**
> "Refactor `lib/core/theme/app_colors.dart` to match `UX_DESIGN_SYSTEM_V1.1.md` Section 2.1. Use `Color(0xAARRGGBB)` for opacity values. Implement as `ThemeExtension<AppColors>` with `copyWith` and `lerp` properly implemented. Don't change the existing `AppThemeX` extension API."

**Component:**
> "Build a `DidoTile` widget per `UX_DESIGN_SYSTEM_V1.1.md` Section 3.4. Single-tile and half-tile variants. Tap feedback: 80ms scale to 0.98 + `HapticFeedback.lightImpact()`. Disable Material ripple. Use `context.colors`, `context.spacing`, `context.radius`, `context.typography`. No hardcoded values."

**Screen:**
> "Refactor `lib/features/home/presentation/screens/home_screen.dart` to match `UX_DESIGN_SYSTEM_V1.1.md` Section 5.1. Replace existing teal hero card with the 2x2 tile dashboard. Add the attention strip component for system alerts. Remove 'Good evening 👋'. Move FAB to bottom-right floating per Section 3.9."

---

# PART VIII — WHAT'S DELIBERATELY NOT IN V1

- AI Studio screen — deferred per V1 spec, hidden behind feature flag
- WhatsApp paste / AI parsing — deferred to v2
- RTL Arabic — deferred to v1.x
- Custom illustrations for empty states — line icons only in v1
- Lottie celebrations — minimum viable motion only
- Light/dark auto-switch by time of day — respect system setting only
- Brand-color customization beyond per-boutique brand color — single teal everywhere
- Variable type scales (responsive) — fixed scale; revisit if iPad
- Thermal printer support
- AI features of any kind in user-facing UI

---

# PART IX — REFERENCE MOCKUPS

The following mockups were generated in Claude Design (April 30, 2026 session) and are the **visual source of truth** alongside this document.

| Screen | Mockup file | Status |
|---|---|---|
| Home | `dido_design_v1/home.png` | Approved (with v1.1 fixes applied) |
| Orders list | `dido_design_v1/orders_list.png` | Approved |
| Products list | `dido_design_v1/products_list.png` | Approved (note: thumbnails to be added) |
| Clients list | `dido_design_v1/clients_list.png` | Approved (note: segment badges + tab strip to be added) |
| Stats | `dido_design_v1/stats.png` | Needs rework per Section 5.6 |
| Customer Detail | `dido_design_v1/customer_detail.png` | Pending generation |

When refactoring Flutter code, use the mockup as the visual target and this document as the implementation reference. They work together — one shows what it looks like, the other shows how to build it.

---

# CHANGELOG

| Version | Date | Change |
|---|---|---|
| 1.0 | April 27, 2026 | Initial — design language, tokens, components, screen specs |
| 1.1 | April 30, 2026 | Token values locked from Claude Design output; added Customer Detail screen (Section 5.5); updated Stats screen (Section 5.6); added Communication Action Bar component (3.13) and Attention Strip component (3.14); locked single easing curve; FAB moved to bottom-right floating; Rule 11 added (color logic by business meaning); input typography forced to 16px; surface-1 set to #FAFAFA in light mode |

---

*This document is the design source of truth for DIDO v1.*
*Update when design decisions change — never silently drift.*
*Parent: `PRODUCT_SPECIFICATION_V1.md`*
*Companion: reference mockups in `dido_design_v1/` (Section IX).*
