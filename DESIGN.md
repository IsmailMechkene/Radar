# Radar design system

The single reference for all UI work. Read it before touching anything in `src/renderer`.
Use the tokens and components below; never hardcode colors, sizes or fonts in components.

## 1. Source and re-extraction

- **Source of truth:** `design/Radar Overview.html`, exported from Claude Design.
- It is a _bundled page_: the real content is a JSON template plus base64/gzip assets inside
  `<script type="__bundler/...">` tags. The screens live in the embedded `Radar.dc.html`, a
  clickable app that renders any screen (`opportunities`, `deadlines`, `pipeline`, `programs`,
  `outreach`, `sources`, `rules`, `settings`, `components`, `menubar`, `notifications`) in
  `light` or `dark`.
- The Overview file itself only _shows_ the cover, Opportunities and the detail drawer. It links to
  other pages (Design system, States, Settings/First run, ...) that are **not** in the repo; their
  screens are still reachable through `Radar.dc.html`.

To re-extract:

```sh
node scripts/extract-design.mjs "design/Radar Overview.html" <outDir>
```

Then, in `<outDir>/3e3eb6e6-….html` (Radar.dc.html):

| Look for                                         | You get                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `TH = {`                                         | every color, shadow and vibrancy token, light and dark                                     |
| `isComponents`                                   | the design-system screen: buttons, pills, inputs, rings, badges, rows, menu, toast, banner |
| `typeScale:` / `spacing:` / `radii:` / `motion:` | type, spacing, radius and motion scales                                                    |
| `isSettings`                                     | the Settings screen markup                                                                 |
| `rc(s)` / `vs(v)` / `chip(`                      | score-ring colors, verdict colors, deadline-chip rules                                     |

`npm run shot` renders any of these screens next to the app (see section 9).

Tokens live in [`src/renderer/theme/tokens.css`](src/renderer/theme/tokens.css). Raw names
(`--bg`, `--sf`, …) are the design's own names, so a value can be checked with a single search.

## 2. Color tokens

Theme is set on `<html data-theme="light|dark">` from the `theme` setting (`system` follows the
OS). Any subtree can pin a theme with `data-theme`. Tailwind classes map to the tokens through
`@theme inline`; Tailwind's default palette is removed, so only these names exist.

| Role                                | Raw token             | Tailwind                           | Light                                            | Dark                                           |
| ----------------------------------- | --------------------- | ---------------------------------- | ------------------------------------------------ | ---------------------------------------------- |
| Window background                   | `--bg`                | `bg-bg`                            | `#F5F5F7`                                        | `#1C1C1E`                                      |
| Surface (cards, rows, inputs)       | `--sf`                | `bg-surface`                       | `#FFFFFF`                                        | `#2C2C2E`                                      |
| Surface 2 (hover on surface)        | `--sf2`               | `bg-surface-2`                     | `#FAFAFC`                                        | `#242426`                                      |
| Fill (hover, chips, search)         | `--fl`                | `bg-fill`                          | `rgba(0,0,0,.04)`                                | `rgba(255,255,255,.05)`                        |
| Fill strong (active nav, track bg)  | `--fl2`               | `bg-fill-2`                        | `rgba(0,0,0,.075)`                               | `rgba(255,255,255,.09)`                        |
| Hairline                            | `--ln`                | `border-line`                      | `rgba(0,0,0,.1)`                                 | `rgba(255,255,255,.09)`                        |
| Hairline strong (controls)          | `--ln2`               | `border-line-2`                    | `rgba(0,0,0,.14)`                                | `rgba(255,255,255,.14)`                        |
| Text                                | `--tx`                | `text-fg`                          | `#1D1D1F`                                        | `#F5F5F7`                                      |
| Text secondary                      | `--tx2`               | `text-fg-2`                        | `#6E6E73`                                        | `#A1A1A6`                                      |
| Text tertiary                       | `--tx3`               | `text-fg-3`                        | `#86868B`                                        | `#8A8A8F`                                      |
| Accent                              | `--ac`                | `bg-accent`                        | `#0A84FF`                                        | `#0A84FF`                                      |
| Accent text (links, plain buttons)  | `--act`               | `text-accent-text`                 | `#0066D6`                                        | `#4DA3FF`                                      |
| Accent soft (selection, focus halo) | `--acs`               | `bg-accent-soft`                   | `rgba(10,132,255,.10)`                           | `rgba(10,132,255,.20)`                         |
| Sidebar vibrancy                    | `--sb`                | `bg-sidebar`                       | `rgba(234,234,239,.66)`                          | `rgba(36,36,40,.62)`                           |
| Glass (popover, toast, scan card)   | `--gl` / `--glb`      | `bg-glass` / `border-glass-border` | `rgba(255,255,255,.74)` / `rgba(255,255,255,.7)` | `rgba(50,50,54,.74)` / `rgba(255,255,255,.08)` |
| Control (selected segment)          | `--ctl`               | `bg-control`                       | `#FFFFFF`                                        | `#636366`                                      |
| Switch track off                    | `--track`             | `bg-track`                         | `rgba(120,120,128,.18)`                          | `rgba(120,120,128,.34)`                        |
| Scrim                               | `--dim`               | `bg-dim`                           | `rgba(0,0,0,.16)`                                | `rgba(0,0,0,.42)`                              |
| Sidebar blobs                       | `--blob1` / `--blob2` | (shell CSS)                        | `oklch(.82 .07 250)` / `oklch(.86 .06 40)`       | `oklch(.42 .08 250)` / `oklch(.38 .06 40)`     |

**Semantic colors.** Each has three tokens: text (`--gr`), soft background (`--grs`), fill/dot (`--grf`).

| Meaning                                 | Text               | Soft bg          | Fill            | Light text / fill     | Dark text / fill      |
| --------------------------------------- | ------------------ | ---------------- | --------------- | --------------------- | --------------------- |
| Strong match, Apply, healthy, confirmed | `text-green`       | `bg-green-soft`  | `bg-green-fill` | `#1A7F37` / `#34C759` | `#30D158` / `#30D158` |
| Maybe, closing soon, slow               | `text-amber`       | `bg-amber-soft`  | `bg-amber-fill` | `#9A5800` / `#FF9F0A` | `#FFB340` / `#FF9F0A` |
| Overdue, broken, destructive            | `text-red`         | `bg-red-soft`    | `bg-red-fill`   | `#C4001A` / `#FF3B30` | `#FF6961` / `#FF453A` |
| Skip, paused                            | `text-gray`        | `bg-gray-soft`   | `bg-gray-fill`  | `#6E6E73` / `#AEAEB2` | `#A1A1A6` / `#636366` |
| Needs review                            | `text-accent-text` | `bg-accent-soft` | —               | accent                | accent                |

Theme-independent: `--on-accent`/`--knob` `#FFF`; settings tiles `--tile-red #FF3B30`,
`--tile-sky #2AABEE`, `--tile-indigo #5E5CE6`, `--tile-gray #8E8E93`, `--tile-blue #0A84FF`,
`--tile-teal #30B0C7`, `--tile-green #34C759`; brand gradient `--brand-from #2D9BFF` →
`--brand-to #0A6CDB`; scan dots `--dot-ok #34C759`, `--dot-scanning #0A84FF`,
`--dot-stale #FF3B30`, `--dot-idle #AEAEB2` (idle is ours, see Deviations).

Contrast (WCAG ratios, measured):

| Pair                             | Light       | Dark        |
| -------------------------------- | ----------- | ----------- |
| `--tx` on `--sf` / `--bg`        | 16.8 / 15.5 | 12.8 / 15.6 |
| `--tx2` on `--sf` / `--bg`       | 5.1 / 4.7   | 5.4 / 6.6   |
| `--tx3` on `--sf` / `--bg`       | 3.6 / 3.3   | 4.1 / 5.0   |
| `--act` on `--sf`                | 5.4         | 5.3         |
| white on `--ac` (primary button) | 3.65        | 3.65        |

`--tx`, `--tx2` and `--act` pass AA everywhere. `--tx3` is below AA in light: use it only for
tertiary meta text and placeholders, never for the only copy of important information. White on
the accent (3.65) passes only AA-large; primary buttons keep it because labels are 13 px
semibold and the design uses it, but don't put long text on accent fills.

## 3. Typography

- **Font stack** (`font-sans`): `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', Inter, 'Helvetica Neue', sans-serif`.
  On Windows this resolves to **Inter**, bundled locally via `@fontsource/inter` (400/500/600/700). No CDN.
- **Mono** (`font-mono`): `ui-monospace, 'SF Mono', Menlo, Consolas, monospace` (paths, specs).
- Base: 13 px, line-height 1.4, letter-spacing −0.003 em, antialiased.
- **Tabular numerals** (`tabular-nums`) for scores, counts, dates, times and anything that updates in place.

| Token (Tailwind `text-*`) | Size | Weight  | Tracking (`tracking-*`)        | Use                                             |
| ------------------------- | ---- | ------- | ------------------------------ | ----------------------------------------------- |
| `large-title`             | 34   | 600     | `large-title` −0.03 em         | Design-system page title                        |
| `title-1`                 | 30   | 600     | `title-1` −0.025 em, lh 1.1    | Page titles (Opportunities, Settings)           |
| `title-2`                 | 22   | 600     | `title-2` −0.02 em, lh 1.22    | Drawer title                                    |
| `figure`                  | 20   | 600     | `figure` −0.02 em, lh 1.2      | Dates and numbers shown large (drawer deadline) |
| `title-3`                 | 17   | 600     | `title-3` −0.01 em             | Section titles                                  |
| `callout`                 | 15   | 600     | `brand` −0.015 em              | Brand name in the sidebar                       |
| `headline`                | 14   | 600     | `title-3` −0.01 em             | Card headline, toolbar title                    |
| `body`                    | 13   | 400     | body                           | Rows, settings, buttons, menus                  |
| `subhead`                 | 12.5 | 400–600 | body                           | Scan card, segmented control, banners           |
| `footnote`                | 12   | 400     | body                           | Secondary/tertiary row lines, pills             |
| `caption`                 | 11.5 | 400–600 | body                           | Badges, setting descriptions                    |
| `caption-2`               | 11   | 600     | `caps` +0.06 em when uppercase | Count badges, section eyebrows                  |
| `micro`                   | 10.5 | 400     | body                           | Token values (mono)                             |

Weights: 400 regular, 500 medium (secondary buttons, chips), 600 semibold (titles, primary buttons, verdicts, active nav).

## 4. Spacing, radius, shadow, borders, blur, motion

- **Spacing:** 4 px base (Tailwind's `--spacing: 4px` multiplier, so `p-4` = 16 px). Design steps: 4, 8, 12, 16, 20, 24, 32, 40, 48.
  Odd values the design uses (7, 10, 14, 22 px) are written as `1.75`, `2.5`, `3.5`, `5.5`.
- **Radius** (Tailwind `rounded-*`): `2xs` 5 (checkbox, kbd), `xs` 6 (small buttons, menu items, time chips), `sm` 7 (buttons, nav items, tiles),
  `md` 8 (inputs, search, segmented track), `lg` 10 (banners), `xl` 12 (popovers, scan card, swatches), `2xl` 14 (settings cards), `3xl` 16 (design-system cards), `full` (pills).
- **Shadow** (`shadow-*`): `card` = `--sh` (level 1, cards), `pop` = `--sh2` (level 2, popovers, toasts, drawers), `window` = `--win`,
  `control` (secondary button), `segment` (selected segment), `knob` (switch knob), `drawer` (drawer edge), `glass-card` (scan card),
  `brand` (logo), `primary` (drawer Apply), `focus` (soft accent halo on fields), `focus-strong` (keyboard focus ring). Level 0 is a hairline only.
- **Borders:** hairline 0.5 px is the default (`hairline`, `hairline-t/-b/-l/-r` utilities, colored with `border-line`/`border-line-2`).
  1 px for focused/invalid fields, unchecked checkboxes and dashed "expected" badges; 1.5 px only on the logo ring.
  At 100% scaling Chromium draws 0.5 px as one device pixel, same as the design renders on this machine.
- **Blur / vibrancy:** sidebar `backdrop-sidebar` = blur 40 px + saturate 180%; glass `backdrop-glass` = blur 30 px + saturate 180%.
- **Motion:**

| Motion                            | Duration / easing                           | Token                              |
| --------------------------------- | ------------------------------------------- | ---------------------------------- |
| Default transition (hover, color) | 200 ms ease-out                             | `duration-(--duration-base)`       |
| Nav item background               | 150 ms ease-out                             | `--duration-fast`                  |
| Row hover lift                    | 220 ms ease-out                             | `--duration-lift`                  |
| Switch knob                       | 250 ms, spring overshoot 1.4                | `--duration-switch`, `ease-spring` |
| Drawer                            | 300 ms                                      | `animate-drawer-in`, `ease-drawer` |
| Popovers, menus                   | scale 0.96 → 1 + fade, 180 ms               | `animate-pop-in`, `ease-pop`       |
| Score ring                        | count up from 0, 600 ms ease-out            | `ScoreRing animate`                |
| Toast                             | rise 8 px + fade 250 ms, auto-dismiss 2.8 s | `animate-toast-in`, `TOAST_MS`     |

`prefers-reduced-motion` shortens every animation and transition to 1 ms, and the score ring skips counting.

Switching light/dark changes everything in the same frame: transitions are off for that frame
(`data-theme-switching` on `<html>`, set in `useAppliedTheme`), and table rows use
`content-visibility: auto` so off-screen rows are not restyled.

Opening a drawer moves nothing but the drawer: the page behind it stays put, the drawer's content is
static when it arrives (no count-up ring in the drawer; its skeleton only shows when loading takes
over 250 ms), and switching postings with the drawer open swaps the content in place.

## 5. Layout

- **Window:** opens **maximized** (full work area; 1920 × 1040 on a 1080p screen with a taskbar). Minimum 1100 × 700.
- **Sidebar:** 240 px (`--sidebar-width`), full height, translucent (`bg-sidebar backdrop-sidebar`) with two color blobs behind it, hairline on the right. Top: on macOS an empty 52 px drag strip for the traffic lights, then the brand row; on Windows/Linux the brand sits in that 52 px strip itself (in line with the toolbar, same bottom hairline, still draggable) and the nav starts 12 px below it.
  Top 52 px is a drag strip, then brand row (`px-5 pt-0.5 pb-4.5`), nav (`px-2.5`, 1 px gaps, separator `mx-2.5 my-3`), scan card pinned to the bottom (`p-3`).
- **Toolbar:** 52 px (`--toolbar-height`), `pl-5`, gap 10 px, hairline bottom; it is the window drag region. Order: back/forward, page title (min 110 px),
  search (flex, max 420 px, pushed right), status pill, theme button. On Windows the right padding grows by the native-controls width.
- **Content:** scrolls under the toolbar; padding 28 px top, 32 px sides, 48 px bottom (`px-8 pt-7 pb-12`).
- **Settings column:** 680 px centered (`--content-max-settings`). Group gap 22 px.
- **Drawer:** 520 px at ≥ 1200 px window width, 440 px below (`--drawer-width`, `--drawer-width-narrow`); starts below the toolbar.
- **Popover:** 240 px wide by default (`--popover-width`), 4 px below its anchor.
- **Toast:** centered at the bottom of the content column, 24 px up.

## 6. Components

All live in `src/renderer/components`. Every interactive one has a visible keyboard focus ring
(`focus-ring` utility: 3 px accent ring at 45%), a disabled state at 40% opacity, and an accessible name.
The dev-only **Components** page (`#/components`, unpackaged builds only) shows all of them in light and dark.

| Component                                                | File                   | Variants / states                                                                                                                                                                                                                                   | Usage rules                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Button**                                               | `Button.tsx`           | `primary` (accent, 600), `secondary` (surface + hairline + control shadow, 500), `plain` (accent text), `destructive` (red fill); sizes `sm` 24 / `md` 28 / `lg` 30; `iconOnly` square; hover darkens 4%, press scales 0.98; disabled 40%           | One primary per view. Destructive only for irreversible actions. Icons 14 px (12 small).                                                                                                                                                                                                                                                                           |
| **FilterPill**                                           | `Pill.tsx`             | inactive (surface + hairline, chevron) / active (accent soft + accent text); with `onClear` an active pill shows a separate × button; 26 px; hover brightness 97%                                                                                   | Table filters. The label opens the filter menu (`OptionMenu`); × clears. Filters that always hold a value keep the chevron.                                                                                                                                                                                                                                        |
| **Chip**                                                 | `Pill.tsx`             | default (fill + hairline) / danger (red soft); optional remove × button; 24 px                                                                                                                                                                      | Keyword and list values (roles, regions, rule words).                                                                                                                                                                                                                                                                                                              |
| **Tag / MetaChip**                                       | `Pill.tsx`             | Tag: 20 px accent soft, radius 6 (merge fields). MetaChip: 20 px fill pill with 11 px icon (Remote, On-site)                                                                                                                                        | Meta information inside rows and cards.                                                                                                                                                                                                                                                                                                                            |
| **Badge**                                                | `Badge.tsx`            | tones `green`, `amber`, `red`, `accent`, `gray`, `neutral`, `outline`, `expected` (dashed `--tx3`); `strong` (600) for verdicts; `dashed` for inferred dates; optional icon; sizes `sm` 20 / `md` 22 / `lg` 24                                      | Verdicts: Apply green, Maybe amber, Needs review accent, Skip gray, unscored = outline "Unscored" (`VerdictBadge`). Deadline chips: overdue red, ≤ 14 days amber, later neutral date, none = outline; inferred dates are dashed with "~". Confirmed = green + circle-check; Expected = `expected` + circle-dashed. `sm` in strip cards, `lg` in the drawer header. |
| **CountBadge**                                           | `Badge.tsx`            | `accent` (solid), `amber`, `red`, `gray`; 11/600 tabular                                                                                                                                                                                            | Sidebar counts. Solid accent only for "new".                                                                                                                                                                                                                                                                                                                       |
| **StatusDot**                                            | `Badge.tsx`            | `healthy`, `slow`, `broken`, `paused`; 8 px with 3 px soft halo                                                                                                                                                                                     | Source health. Scan state uses `ScanDot` (shell).                                                                                                                                                                                                                                                                                                                  |
| **Switch**                                               | `Switch.tsx`           | on (accent) / off (track) / disabled; 36 × 22, knob 18 on a spring                                                                                                                                                                                  | Settings toggles. Always has `label`. Saves immediately.                                                                                                                                                                                                                                                                                                           |
| **SegmentedControl**                                     | `SegmentedControl.tsx` | text or `iconOnly`; selected = control bg + segment shadow + 500; 24 px segments in a fill track                                                                                                                                                    | 2–4 mutually exclusive options. Arrow keys move the selection.                                                                                                                                                                                                                                                                                                     |
| **TextInput**                                            | `Input.tsx`            | `md` 32 px (surface + hairline) / `sm` 24 px filled chip; focus 1 px accent + soft halo; `invalid` red border + text                                                                                                                                | Text fields commit on Enter or blur in Settings. Escape reverts.                                                                                                                                                                                                                                                                                                   |
| **SearchField**                                          | `Input.tsx`            | 30 px fill + hairline, search icon, `Kbd` hint; hover fill-2; focus halo                                                                                                                                                                            | Toolbar search only. Ctrl+K (⌘K on macOS) focuses it.                                                                                                                                                                                                                                                                                                              |
| **Kbd**                                                  | `Input.tsx`            | 11 px on surface, hairline, radius 5                                                                                                                                                                                                                | Shortcut hints. Use `shortcutLabel()` for the platform modifier.                                                                                                                                                                                                                                                                                                   |
| **Select**                                               | `Select.tsx`           | `sm` 26 px inline trigger / `md` 32 px field, chevrons-up-down; glass listbox; `filterable` adds a filter field                                                                                                                                     | Pick one of many. Use `filterable` for long lists (time zones). Keyboard: ↓/↑ open and move, Enter picks, Esc closes.                                                                                                                                                                                                                                              |
| **Checkbox**                                             | `Checkbox.tsx`         | checked (accent + check) / unchecked (1 px line-2); 16 px, radius 5                                                                                                                                                                                 | Row selection.                                                                                                                                                                                                                                                                                                                                                     |
| **TableRow / RowTitle**                                  | `TableRow.tsx`         | 56 px, hairline top, no zebra; hover/cursor `fill`, selected (checked or open in the drawer) `accent-soft`; keyboard focus = 2 px inset accent ring; `inset` `sm` 16 px / `md` 22 px; title 13/600 over 12 px tertiary reason with a secondary lead | Opportunity-style tables. Rows use a roving tabindex (the cursor row is tabbable).                                                                                                                                                                                                                                                                                 |
| **ScoreRing**                                            | `ScoreRing.tsx`        | sizes `hero` 88 (stroke 2.6, 28 px number + "of 100") / `xl` 88 / `lg` 64 / `md` 44 / `card` 40 (stroke 3.5, 13 px) / `sm` 32 (stroke 4); color green ≥ 75, amber ≥ 55, gray below; `null` = empty track and "–"; `animate` counts up               | The only colorful element in a table row. Track is `--fl2`. `hero` in the drawer, `card` in the new-results strip, `sm` in rows.                                                                                                                                                                                                                                   |
| **Drawer / DrawerClose**                                 | `Drawer.tsx`           | 520 / 440 px, slides from right below the toolbar, drawer shadow; Esc closes; focus moves in and back                                                                                                                                               | Detail views over a table. Header 20/24 px padding, title `title-2`.                                                                                                                                                                                                                                                                                               |
| **Popover / Menu**                                       | `Popover.tsx`          | glass, radius 12, `pop` shadow, 5 px padding; items 28 px, highlighted item accent-filled, destructive red, shortcut right at 70%                                                                                                                   | Context menus and select lists. Closes on outside click and Esc.                                                                                                                                                                                                                                                                                                   |
| **Toast**                                                | `Toast.tsx`            | 40 px glass pill; `success` (green check) / `error` (red ×); optional action (Undo); one at a time; `useToastLift` raises it 84 px above a bottom bar                                                                                               | Confirm every save and every action. Errors say what failed ("Not saved: …") and stay 6 s.                                                                                                                                                                                                                                                                         |
| **Banner**                                               | `Banner.tsx`           | `danger` (red soft) / `warning` (amber soft); triangle-alert icon; optional description and trailing action                                                                                                                                         | Inline problems: stale scans, broken sources, page changed.                                                                                                                                                                                                                                                                                                        |
| **SidebarItem**                                          | `SidebarItem.tsx`      | 32 px; active = fill-2 + 600 + accent icon; hover fill; optional CountBadge                                                                                                                                                                         | Main navigation. `aria-current="page"` on the active item; ↑/↓/Home/End move focus.                                                                                                                                                                                                                                                                                |
| **Toolbar / ToolbarTitle / ToolbarButton / ToolbarPill** | `Toolbar.tsx`          | 52 px drag region; 28 px icon buttons (`secondary` 16 px icons, `tertiary` 18 px chevrons, disabled 50%); 28 px status pill                                                                                                                         | One toolbar per window.                                                                                                                                                                                                                                                                                                                                            |
| **GroupedSection / GroupedRow / IconTile**               | `GroupedList.tsx`      | section title 13/600; radius-14 card with `card` shadow; rows min 48 px, 16 px padding, hairline between; 26 px colored tile with 14 px white icon (stroke 2); `below` slot for chip lists                                                          | Settings-style lists. One tile color per row from the tile palette.                                                                                                                                                                                                                                                                                                |
| **Icon**                                                 | `Icon.tsx`             | Lucide, stroke 1.5 default (2 in tiles, 3 for checks); sizes 11–18                                                                                                                                                                                  | Every icon. Decorative icons are `aria-hidden`.                                                                                                                                                                                                                                                                                                                    |
| **OptionMenu / MenuAction**                              | `OptionMenu.tsx`       | 236 px checkable list for a `Popover`: optional 11/600 heading, 28 px items, check column, right-aligned counts at 70%, highlighted item accent-filled; single (`menuitemradio`) or `multi` (`menuitemcheckbox`); footer action row                 | Filter and sort menus. Counts show how many results each option leaves with the other filters applied. ↑/↓ move, Enter/Space pick.                                                                                                                                                                                                                                 |
| **OrgAvatar / BrandMark**                                | `Brand.tsx`            | OrgAvatar: 32 px (`sm`) / 36 px (`md`) monogram tile, white initials on `oklch(--monogram-l --monogram-c hue)`; BrandMark: 26 px (`sm`) / 52 px (`lg`) app mark                                                                                     | Org avatars in strip cards and the drawer header (hue derived from the name). BrandMark in the sidebar and dialogs.                                                                                                                                                                                                                                                |
| **ConfirmDialog**                                        | `ConfirmDialog.tsx`    | 280 px glass card centred over a `--dim` scrim, 52 px app mark, 13/700 title, 12 px message, Cancel + destructive button                                                                                                                            | Only for bulk or irreversible destructive actions (bulk dismiss). Focus starts on Cancel; Tab cycles; Esc and a scrim click cancel.                                                                                                                                                                                                                                |
| **Skeleton / Shimmer**                                   | `Skeleton.tsx`         | blocks in `fill` (or `fill-2` when `strong`); radius 5; `Shimmer` sweeps `--shim` across its container in 1.5 s                                                                                                                                     | Loading states that mirror the final layout (strip cards, table rows, drawer).                                                                                                                                                                                                                                                                                     |
| **ColumnPortal / WindowPortal**                          | `Overlay.tsx`          | portals into hosts owned by the shell: the content column (drawer, bulk bar) or the whole window (dialogs)                                                                                                                                          | Anything that floats over page content and must not scroll with it.                                                                                                                                                                                                                                                                                                |

Scanning: **Scan now** (sidebar card, the empty Opportunities page, and Ctrl/Cmd+R) runs every enabled source in the main process. The card shows live progress, a toast reports the result ("Scan finished · 12 new opportunities", red when sources failed), and the Opportunities list reloads. State comes from `ScanProvider` (`src/renderer/src/state/scan.tsx`); wording from `describeScan()` (`lib/scan-status.ts`).

Shell pieces (`src/renderer/src/shell`): `Sidebar` (brand, nav, scan card), `ScanCard` / `ScanPill` / `ScanDot`,
`AppShell` (router, toolbar, content, toast viewport). Page title: `PageTitle` (30/600 + 13 px secondary subtitle).

### Opportunities page

Built from the design's `opportunities` screen (`src/renderer/src/pages/opportunities/`). Top to bottom:

1. **Header:** `PageTitle` ("Opportunities", subtitle "N open · N new since <weekday> · sorted by <sort>") and the sort button (secondary, arrow-down-up, `OptionMenu`: Score, Deadline, Newest, Posted). Score sort puts Skip rows last, whatever their score.
2. **New since your last visit:** eyebrow (11/600 caps) and the last-visit time; cards in 5 columns (3 below 1200 px), radius 14, 14 px padding, `card` shadow, hover lifts 2 px to `pop`. A card holds OrgAvatar `sm`, ScoreRing `card`, a 14/600 title clamped to 2 lines, "org · location", MetaChip + VerdictBadge `sm`, and a hairline footer with the long deadline label. "See all N" filters to new items. Items first seen after the previous visit are new (first visit: the last 3 days); the marker advances once per session.
3. **Saved views:** tab bar (fill track, radius 10, 26 px tabs, 12.5/500, count in 11 px tertiary): All, Strong matches (verdict Apply), Closing soon (≤ 14 days), Remote, Starred. ←/→ move.
4. **Filters:** FilterPills Verdict, Score, Remote, Location, Deadline, Source (plus "New since last visit", or "N new matches" after opening a new-match alert, when active), "Clear all", result count right-aligned.
5. **Table:** radius-14 card; 34 px header (11/600, +0.04 em, caps, tertiary); 56 px rows. Wide columns `16 32 1fr 112 84 150 50 112 100 18` (checkbox, score, role, location, remote, source, posted, deadline, verdict, star); below 1200 px Remote, Source and Posted drop (`16 32 1fr 104 104 96 18`). A starred row shows an amber filled star.
6. **Drawer:** header (avatar, org, "location · remote · Posted 2d ago", star, dismiss, close; 22/600 title; Apply primary, Add to pipeline and Copy for deep review, all 30 px). Body on `--bg` with 14 px gaps: score card (hero ring, headline by verdict or "Out", the one-line reason under it; then red "Out" and amber "Check first" lines, the four factors with their importance after the label and "Strong / Partial / None ·" (green / amber / gray) before the detail, and bonuses: 6 px bars, green/gray, 13/600 values; a version 1 breakdown keeps its point bars sorted by points until re-scored), eligibility notes (amber flags, "Flagged, not skipped"), deadline (status badge, 20/600 date, chip label, quoted original sentence), original description (collapsed to 62 px with a fade, toggle), sources (one 40 px row per source with an external-link button).
7. **Bulk bar:** glass pill at the bottom centre while rows are checked: count, Star (S), Dismiss (X, confirms via ConfirmDialog), Add to pipeline (primary), clear.

States: skeleton strip and 8 skeleton rows while loading; "No opportunities yet" (development builds offer **Load sample data**); "Nothing matches these filters" with a one-sentence reason, Clear filters and, for 7/14-day windows, "Widen to 30 days"; an error banner with Retry.

Keyboard: j/k move the cursor (the drawer follows when open), Enter opens, s stars, x dismisses (several checked: asks first), Space checks the cursor row, Esc closes the drawer or clears the selection. Ctrl+K focuses search, which filters title, org, location, source and description (every word must match).

### Pipeline page

Built from the design's `pipeline` screen (`src/renderer/src/pages/pipeline/`). Top to bottom:

1. **Header:** `PageTitle` ("Pipeline", subtitle "N entries · N follow-ups due"), **Import CSV** (secondary) and **Add entry** (primary).
2. **Status strip:** one radius-14 card, 8 equal columns (hairline between): status dot + 11.5 px label, 22/600 tabular count (tertiary when 0).
3. **Table:** columns `minmax(0,1.3fr) 148 56 52 200 minmax(0,.85fr) minmax(0,1fr)` (organization, status, planned, sent, follow-ups, contact, notes); below 1200 px Notes drops. Organization cell: 28 px `OrgAvatar xs`, 13/600 org over the role (own role, else the linked posting or program). Status: 26 px pop-up button (dot, label, chevrons) opening a 200 px glass menu (check column, dot, label); ↑/↓, Enter. Follow-ups: chips "+7 Oct 26" (clock, upcoming), "+7 Oct 26" (check, done), a due one alone in amber ("Follow-up due Oct 26", bell), "After sending" before anything is sent.
4. **Drawer:** edit form (organization, role, status, planned send, sent, contact, email or link, notes), follow-up chips, link to the posting or program; Delete (asks first), Cancel, Save (only when something changed). **Add entry** opens the same drawer empty.

Status colors: Not started / Not eligible gray, Drafted secondary text, Sent / Follow-up sent accent, Interview / Offer green, Rejected red. Marking a row Sent fills in today's sent date and plans follow-ups at +7 and +14 days (09:00 local); the toast offers Undo, which also clears that sent date.

States: skeleton rows while loading; "No entries yet" with the three ways to add; an error banner with Retry; after an import, an amber report lists every row or value that was not imported, and unused columns.

### Deadlines page

Built from the design's `deadlines` screen (`src/renderer/src/pages/deadlines/`). Top to bottom:

1. **Header:** `PageTitle` ("Deadlines", subtitle "N in <month> · N due within 7 days · N overdue"), a List / Month `SegmentedControl` (remembered per viewer), **Export .ics** (secondary) and **Add deadline** (primary).
2. **Main card** (`minmax(0,1fr)` next to a 300 px column):
   - **List:** groups Overdue (last 30 days), This week, Next 30 days, Later; 11/600 caps group headers on `surface-2`. Rows `56 28 1fr 150 130 64`: month (red caps) over the day (17/600), 28 px avatar, title over "org · Thu, Nov 12, 2026", Confirmed (green, circle-check) or Expected, unconfirmed (dashed, circle-dashed) badge, time-left chip (red overdue, amber ≤ 14 days, neutral later; dashed when expected), bell (accent = reminders on, bell-off = none, check = done) and a "⋯" menu (open the link or program page; delete a manual deadline).
   - **Month:** 52 px header (17/600 month, previous / next, Today, legend), Monday-first 6 × 7 grid of 86 px cells, today in an accent circle, outside days on `surface-2`; up to 3 chips per day (dot: filled = confirmed, dashed = expected; red overdue, amber within 7 days, accent later) and "+N more".
3. **Due soon** (300 px): cards for tracked deadlines and window openings within 14 days (overdue up to a week), and follow-ups that are due; time-left chip, date, **Snooze** (1 day) and **Done** (no more reminders; toast with Undo).
4. **Add deadline** drawer: what is due, organization, date, link, notes. A manual deadline gets the same reminders as a starred one.

Window openings ("IAESTE Tunisia: window opens") appear as their own rows and chips. Opportunities without a date are not listed; their reminders are off unless starred or in the pipeline.

### Programs page

Built from the design's `programs` screen (`src/renderer/src/pages/programs/`).

1. **Header:** `PageTitle` ("Programs", "Recurring student programs. Radar watches each page and flags changes." plus "N changed, review.") and **Watch a program** (secondary).
2. **Cards:** 3 columns (2 below 1200 px), radius 16, 18 px padding, 14 px gaps; programs with a change first. A card: 40 px monogram tile, 15/600 name over the organization (and the status when it is not Watching), an edit button, the dates badge (Confirmed green / Expected, unconfirmed dashed / Rolling / No dates yet), then label–value rows (100 px labels): Typical window, Next cycle, Last cycle, Next check (red "Last check failed" with the error on hover; "No page to watch" without a URL). Closed and Not applicable cards are dimmed.
3. **Change alert** (amber card border at 55%): amber-soft block, "Page changed, review" and the time found, the diff in mono 11 px (removed lines red with strike-through, added lines green, "… N more changed lines"), **Update deadline** (amber fill) and **Mark reviewed**.
4. **Footer:** globe and the page (opens in the browser), **Check now** (spins while fetching; the toast says changed, no change, baseline saved, or why it failed).
5. **Drawer:** program, organization, status (Watching, Open now, Applied, Closed, Not applicable), official page, dates status, window opens, deadline, typical opening and deadline, notes. From **Update deadline** it shows what changed, starts the dates as Confirmed and saves as "Save and mark reviewed". Only programs you added can be deleted.

Editing a seeded program makes it yours: the seed file no longer overwrites it. Changing a watched page starts a new baseline. Pages are always requested in English, so a site that localizes by IP does not look changed.

### Sources page

Built from the design's `sources` screen (`src/renderer/src/pages/sources/`).

1. **Header:** `PageTitle` ("Sources", "13 sources · 11 healthy · 1 broken · 1 paused · 2 not available yet") and **Add source** (primary).
2. **Groups** by access method (API, RSS, Public page, Email alerts, Manual; only groups that have sources): 11/600 caps heading with the icon and "· N sources", then a radius-14 card. Rows `minmax(0,1fr) 104 64 180 40 98`: `StatusDot` (healthy green, returned nothing once amber, broken red, paused / not available / not run gray) and name over the detail (Ashby board, program page, or why a pending source is not available), Last run, Found (open postings it lists; red at 0), Last error, a `Switch` (pause / resume, Undo in the toast; disabled for sources without an adapter) and **Test fetch**.
3. **Broken note** under a broken row (red soft): "Returned nothing for 3 runs." or "The last fetch failed." with what to do, and a Test fetch link.
4. **Test fetch sheet** (drawer): OK / Failed, time, items parsed (and skipped), the first 25 postings with their type and a link, or the first lines of a watched page's text; "Nothing is saved."; Delete source for sources you added.
5. **Add source sheet:** Ashby job board (board link or name, company) or Web page to watch (name, URL); Test fetch previews the first 6 results before adding.

Broken uses the sidebar's rule: last fetch failed, or nothing found 3 runs in a row. Paused sources are skipped by scans and page checks, and pausing survives restarts.

### Outreach page

Built from the design's `outreach` screen (`src/renderer/src/pages/outreach/`).

1. **Header:** `PageTitle` ("Outreach", "Draft cold emails with merge fields. You send them yourself.") and **Templates** (secondary).
2. **Card** (radius 16, 710 px high, `300px | 1fr`): left, on `surface-2`, a filter field and the organizations from the Pipeline (32 px avatar, org, status on the right: "Emailed Oct 19" / "Follow-up due Oct 26" amber, "Interview" green, "Draft ready" / "Not started" tertiary, role below). Right: header (avatar, org, `Select` "Template: …", Fields / Preview `SegmentedControl`), the amber "You already emailed this organization on Oct 19." warning with **Write follow-up instead** (only when a first-email template is open for an emailed row), To and Subject lines, then either the field inputs (two columns; "from Pipeline" or "every organization" hints) or the rendered email with unfilled fields as accent `Tag`s, and the footer: shield, "Radar never sends email for you." (or which fields are still missing), **Copy**, **Open in Mail** (primary).
3. **Templates drawer:** template picker and New, name, First email / Follow-up, subject, body, Insert chips for common fields, Save / Delete (one template always stays).

Fields fill from the Pipeline row (company, role, first name from a person's contact, email, sent date), then the shared values ("my …", saved once), then what was typed for that organization. Copy and Open in Mail stay disabled until every field is filled. Open in Mail offers **Mark sent** in its toast, which starts the follow-ups.

### Radar Copilot page

Opt-in AI reviews (`src/renderer/src/pages/copilot/`, rules in `lib/copilot.ts`). Not in the design file; built from the Outreach page's parts. Deviation: the `ConfirmDialog` (normally destructive-only) guards **Review all**, which spends hours of the user's Claude plan.

1. **Header:** `PageTitle` ("Radar Copilot", "AI reviews by your own Claude Code of what your rules passed." plus "N reviewed · N waiting" or "Reviewing Acme · N more queued") and **Review next 20** (primary) with **Review all N…** (secondary, only above 20; asks first in a `ConfirmDialog` that states the time, about 15 s each); **Stop** while a run is going.
2. **Banners:** amber "Radar Copilot is off." / "Add your master CV first." with **Open Settings**; red "The last Copilot job failed." with the reason.
3. **Card** (radius 24, fills the height left in the content column, at least 520 px; `340px | 1fr`). Left (`CopilotList.tsx`, on `surface-2`): a filter field, then foldable groups with sticky 11/600 caps headings and counts: Worth applying (A/B), Borderline (C), Not worth it (D/F), Waiting for a review (folded once any review exists). Rows: 32 px avatar, title over "org · city" (file icon when a CV exists), on the right the grade `Badge` "A 4.6" (A/B green, C amber, D/F gray) or Waiting / Queued / Reviewing… (accent) / Failed (red). Right: header (avatar, title, org · location · work mode, **Open**, **Add to Pipeline** (primary for A/B), **Review** / **Review again** (plain once reviewed)), Review / Tailored CV (`SegmentedControl`), then the review (`ReviewView.tsx`), most useful first: a 56 px grade tile (green / amber / gray soft) beside the verdict (`title-3`: Worth applying / Borderline / Skip) and its one-line reason, then both scores labelled ("2.3 / 5 AI review", "79 / 100 your rules") and "Reviewed Oct 20 · Sonnet"; the accent-soft **Next step**; Holding it back (red circle-x: red flags, then gaps) next to What works (green circle-check); summary and Pay; and "All 10 ratings, lowest first" folded (`132px 70px 1fr`: label, five-segment meter red 1–2 / amber 3 / green 4–5, note). Footer: shield, "The rule score stays as it is."
4. **Grades** come from the 0–5 score in code (A 4.5+, B 4.0+, C 3.5+, D 3.0+, F), never from the model.
5. **Tailored CV tab** (`CvView.tsx`): "Made Oct 20 · Sonnet", **Make again** and **Save PDF** (primary); the accent-soft "What was tailored (check before sending)" list; then a preview card (radius 12, `card` shadow): name `title-2`, headline, contact line, summary, Skills and each section under 11 px caps headings with a hairline. Empty: file icon, "No tailored CV yet" and **Make tailored CV**. A file icon before the org in the list marks postings that have one. The PDF itself is a separate print template (`src/main/copilot/cv.ts`, plain black and grays, A4), not app UI.

### Rules page

Built from the design's `rules` screen (`src/renderer/src/pages/RulesPage.tsx`, rules in `lib/rules.ts`). Deviation: no point sliders; rules are filter-then-rank (SPEC section 6), edited with `SegmentedControl`s and keyword lists.

1. **Header:** `PageTitle` ("Rules", "Filter first, then rank. Every reason on a result traces back to one line here."); with no edits **Re-score everything** (primary) and, when your version is in use, **Reset to defaults** (asks first); with edits **Discard changes** and **Save and re-score**.
2. **Section index** (Strictness, What matters, Out, Bonuses, Checks: small buttons that scroll to each card), then a **left column** of five cards made of rows (label and description, a control, then the list size "23 keywords" that opens its chips and an Add field in place; one list open at a time; lists keep at least one item; a small accent dot marks a row that differs from the saved rules): **Strictness** (Skip / Maybe / Apply bar and Relaxed / Normal / Strict), **What matters** (Role, Skills, Internship, Location, each Off / Low / Normal / High; under Role, each title group Strong / Partial with its keywords summarized on one line), **Out** (title words, words allowed in intern titles, work authorization that excludes you, languages you work in, then the fixed rules: not an internship, wrong workplace, deadline passed), **Bonuses** (visa friendly +10, watchlist +5, in green), **Checks** (work authorization unclear, experience asked, school agreement, then GPA asked and posting in another language).
3. **Live preview** (380 px, sticky): postings from your own list across verdicts, scored with the edited rules by the same engine (score ring, title, org, verdict, "was Maybe" in accent when the verdict changes, else "+N vs saved", and why: the out reason, "Check first: …", "Under Maybe (40)" for a low score, else the strongest factors).

Your rules are stored in the database (seeds/rules.json stays the default and ships read-only); a saved version that no longer validates is reported and the defaults are used.

### Lock screens

Design reference: `Radar Sign in Window.dc.html` (the user's design file), built with Radar's tokens and components (`src/renderer/src/lock/`). Its Microsoft sign-in, name field, "Continue without an account", terms line and post-sign-in sync screen are left out: there is no Microsoft provider, accounts are required, and no page exists for those yet.

**Login window.** While locked, Radar shows a login window of its own instead of the app window:
1080 × 680, centred, resizable down to 900 × 600, on `--bg`. Unlocking (once the recovery key is
saved) replaces it with the app window, maximized; Lock replaces the app window with a new login
window. The new window appears before the old one closes, so there is no gap. Locking from the tray
while the window is hidden just closes it; **Open** then shows the login window. The app window
mounts the app (providers included) only while unlocked, so locking unmounts every page.

Layout:

1. **Title row**, 42 px (`--lock-titlebar-height`), the window's drag region across the full width:
   `BrandMark sm` and "Radar" (`callout` 600, `brand` tracking) 20 px from the left (moved right of
   the traffic lights on macOS, `.lock-brand`); the window buttons (`WindowControls`) at the right
   end, as tall as the row.
2. **Left column:** the screen in a `--lock-form-width` 320 px column centred in the remaining
   space. Optional **back link** above the title (chevron-left, `subhead` secondary, `fill` on
   hover): "Back to sign in", "Back". Optional **hero tile** (44 px, radius 12, 22 px icon) on
   `accent-soft` / `accent-text`: Mail on the email screens, Key on Save your recovery key, Globe on
   Continue in your browser. Title `title-login` (24 px, 600, -0.022em), one line of `body`
   secondary text. Fields 12 px apart: `footnote` 600 labels (with an optional link at the end of
   the label row, e.g. **Forgot password?**), `lg` 34 px `TextInput`s; password fields have a
   show/hide eye button inside their end. Errors show under their field (`footnote` red,
   `circle-alert` icon) and turn it invalid. The primary button is `xl` (34 px), full width, 20 px
   below the fields, with a small spinner while busy. Optional **footer link** under a hairline:
   "New to Radar? **Create account**", "Have an account? **Sign in**", "Forgot your password?
   **Reset it**", "Don't have it here? **Start empty**".
3. **Right panel** (`LockPanel`): half the window (`--lock-panel-width` 50 %), inset 12 px from the
   right and bottom edges, below the title row; radius 14 (`2xl`), `surface-2`, hairline border.
   - **Tip** at the top (64 px down): "DID YOU KNOW?" (`caption-2` 600 caps, tertiary), the tip as a
     centred `title-3` 600 headline (fades in when it changes), then a row of dots (one per tip,
     6 px; `fg-2` current, `line-2` others; clickable) and a `plain` **Next tip ›**. Tips rotate
     every 9 s and pause while the pointer or focus is on them; each one describes something Radar
     really does (`LOGIN_TIPS`).
   - **Light** along the bottom 62 %: five blurred circles (`.login-blobs`: orange, red, blue,
     purple, yellow from `--glow-*`, blur `--blur-blob` 52 px, at `--glow-opacity` 0.9 light,
     0.7 dark). Decoration only, static.
   - **Icon** centred 20 % from the bottom: Radar's icon as three stacked 120 px tiles seen at an
     isometric angle (`rotate-x-58 rotate-z-45`): a frosted `glass` tile and a `surface-2` tile
     stepping back 10 and 5 px, and the brand gradient tile (ring and dot) on top, corners
     `--radius-icon`.

New passwords (create account, Set up Radar, Choose a Radar password, Choose a new password, Use
your recovery key) use one field with show/hide, a four-step strength bar (empty `fill-2`; Weak
`red-fill`, Fair `amber-fill`, Good and Strong `green-fill`, with the label at its end) and three
requirements ticked as they are met (`circle` / `circle-check`, `caption`, green when met): 10+
characters, upper and lower case, number or symbol (`passwordChecks` in `shared/password.ts`).
Passwords set before keep working: unlocking only needs the old 8-character minimum.

Screens (with accounts; see `AccountScreens.tsx`):

- **Sign in to Radar / Create your account** (first run opens on Create): **Continue with Google**
  (secondary `xl`, Google's "G" from `--google-*` tokens, required by Google's branding rules), an
  "or with email" hairline divider, Email, Password (Forgot password? in its label row) or Create a
  password, the primary button, and the footer link to the other one. **Connect an account** (data
  from before accounts, after unlocking) and **Sign in again** (data linked to an account, no
  session; only that account, no Create link) use the same form. **Reset your password** (back link
  "Back to sign in"): Email and **Send reset link**.
- **Verify your email** (after sign-up; back link "Back" returns to the form): Mail tile, six 44 px
  code boxes over one hidden input (typing, paste and one-time-code autofill; the current box gets
  the accent ring; red when the code is wrong), **Verify and continue** (also sent by itself at the
  sixth digit). Opening the email's link on this computer works too. Under it "Didn't get it?
  Resend in 0:59", then a **Resend code** link (one minute apart, Supabase's limit).
- **Check your email** (after a reset request): Mail tile, back link and primary **Back to sign
  in**, and the same resend line (**Resend link**).
- **Continue in your browser:** while Google sign-in is open; Globe tile, secondary Cancel.
- **Choose a Radar password** (first Google sign-in): says it is not the Google password.
- **Choose a new password** (from the reset link): the recovery key first when data is kept here.
- **Your password changed:** the recovery key once, after the password was changed elsewhere.
- **Bring your data here** (first sign-in on another computer of an account that syncs): the
  recovery key; footer "Don't have it here? **Start empty**" (a new key here; Settings links the
  data later).
- **Welcome back:** "Signed in as …"; Google users type their _Radar password_. Footer: email users
  get **Reset it** (Reset your password: sends the link to their address), Google users and data
  from before accounts **Use recovery key** (Use your recovery key: the key in mono, then a new
  password).

Without accounts (screenshot runs only): **Set up Radar** (new password; with an existing
unencrypted database the text says it will be encrypted and the button reads "Encrypting your
data…" while it runs), **Save your recovery key** (Key tile; the key in mono on a `fill` block, two
lines of four groups; **Copy recovery key**; a `Checkbox` "I saved my recovery key"; Continue stays
disabled until it is checked; shown once, a key never confirmed is replaced at the next unlock),
**Welcome back**, and **Radar can't open your data** (the reason; no buttons: nothing here may
overwrite the data).

The login window uses the theme last applied in the app (remembered in local storage, since
settings are unreadable while locked). **Lock Radar** is a toolbar icon button (Lucide `lock`)
after the theme button; the tray menu has **Lock** while unlocked.

**Settings → Account** (first group): the email with "Signed in with Google/email" and what opens
the data here, a session badge (Connected green, Offline amber, Session ended red), and **Sign out**
(locks; the same account signs in again), which becomes a primary **Sign in again** when the session
ended. Between them, **Sync** (sky tile, `refresh-cw`): "Last synced 3 min ago" and changes waiting,
a badge (Up to date green, Syncing gray, Offline amber, Paused red when signed out, Not syncing red)
and **Sync now**. When this computer's data was encrypted before joining, a **Link this computer**
row (indigo tile, `key-round`) holds the recovery key field (mono) and a primary **Link** button.

## 7. Do / Don't

- **Do** use tokens through Tailwind classes or `var(--…)`. **Don't** write hex/rgb values, px font sizes or font names in components.
  (Exceptions that must stay literal are in `tokens.css` and `shared/theme.ts`, which a test keeps in sync.)
- **Do** keep the score ring the only colorful element in a table row; verdict and deadline badges use soft tints.
- **Don't** use emoji in the UI. Icons are thin-stroke **Lucide** (`lucide-react`, stroke 1.5).
- **Do** use hairlines (0.5 px) for borders and separators; **don't** add zebra striping or heavy dividers.
- **Do** keep one accent color. Green/amber/red/gray carry meaning only (match, soon, broken, skip).
- **Do** show an honest empty or idle state instead of sample data (no fake counts beyond the marked sidebar placeholders).
- **Do** confirm every save with a toast and offer Undo when the change is reversible; **never** fail silently.
- **Do** give every control a visible label or `aria-label`, and keep everything reachable by keyboard.
- **Don't** draw fake macOS traffic lights. Window controls look native per platform: macOS keeps its own, Windows and Linux get page-drawn buttons with Windows 11 metrics.
- **Do** use `tabular-nums` for numbers that line up or change.
- **Don't** add controls that do nothing yet. Leave them out until the feature exists.

## 8. Window chrome by platform

| Platform                         | Title bar                                                                          | Backdrop                                                                                          | Status                                            |
| -------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Windows 11 22H2+ (build ≥ 22621) | Hidden; min/max/close drawn by the page (`WindowControls`)                         | `backgroundMaterial: 'mica'`; page background transparent, sidebar `--sb` over Mica, blobs hidden | In code, **untested** (dev machine is Windows 10) |
| Windows 10 / older               | Same page-drawn buttons                                                            | None: solid `--bg` window, CSS blobs + `--sb` + backdrop blur reproduce the design's vibrancy     | **Tested**                                        |
| macOS                            | `hiddenInset`, native traffic lights at (20, 20) in the sidebar's 52 px drag strip | `vibrancy: 'sidebar'`                                                                             | In code, **untested**                             |
| Linux                            | Same page-drawn buttons as Windows                                                 | None                                                                                              | Untested                                          |

**Window buttons** (`components/WindowControls.tsx`, Windows and Linux): minimize, maximize/restore
and close at the end of the toolbar (and above the login window's panel), flush with the window's
corner and as tall as their bar. Windows 11 metrics: `--caption-width` 46 px per button, 10 px
one-stroke glyphs, `fill` on hover and `fill-2` pressed, close `--caption-close` red with a white
glyph. Glyphs are `fg-2`, `fg-3` while the window is inactive; maximize becomes restore when
maximized (main sends `window:state-changed`). Not in the tab order, like native ones. Because the
page draws them, dialogs dim them, blurs apply and they change theme in the same frame as the page.
Resizing, Aero snap and double-click to maximize stay native; the Windows 11 snap-layout flyout on
hovering maximize does not appear (only native caption buttons get it). Main sets only the native
window background per theme (`WINDOW_BACKGROUND`, equal to `--bg`).
The material choice is a pure function (`src/main/window-material.ts`), exposed to the page as
`<html data-material>` through `window.radar.app.getWindowInfo()`.

**App icon** (`resources/`, drawn by `scripts/make-icons.mjs`, run `npm run icons`): BrandMark at
icon scale. A tile with 22.5 % corners (`--radius-icon`) in the brand gradient (`--brand-from` to
`--brand-to`, top to bottom), a soft white light from the top edge and a thin light rim; centred, a
white ring and dot (the BrandMark) lifted by a soft dark-blue shadow; behind them a faint outer
ring and one still radar sweep at the upper right, fading in across its angle. At 32 px and under
only the tile, ring and dot remain, drawn thicker so they stay sharp. Files: `icon.svg` (master),
`icon.png` 512 px (Linux window icon), `icon.ico` 16 to 256 px (Windows window and taskbar),
`icon.icns` 16 to 1024 px (macOS: the tile is 824 px on Apple's 1024 px grid, with its drop
shadow), `tray.png` 16 px and `tray@2x.png` 32 px. Each size is rendered from the vector, not
scaled from a large one.

## 9. Checking against the design

```sh
npm run shot
```

Builds, opens the app (with a throwaway profile) and the design file in windows of the same size
(the primary display's work area), and saves PNGs in light and dark to `shots/` (git-ignored):
`app-<route>-<theme>.png`, `design-<route>-<theme>.png`, long pages as `-2`, `-3`… parts, plus
`shots/compare.html` showing them side by side. Pairs: Opportunities (dev sample data loaded into the
throwaway profile), the detail drawer (app: first row; design: `drawer="hf1"`), Settings, Components.
The throwaway profile is set up with a random password and unlocked automatically.

## 10. Deviations from the design file

| What                                                                                       | Design                                                                       | App                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                                                     |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Window controls                                                                            | macOS traffic lights drawn in the sidebar                                    | Windows-style buttons drawn by the page at the toolbar's right end (`WindowControls`); sidebar keeps an empty 52 px drag strip                                                                                                                                                                                                                                                                                                                                                                       | Brief: no fake macOS buttons on Windows                                                                                 |
| Window size                                                                                | 1440 × 900 frame                                                             | Opens maximized (full work area)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | User request: full screen, not 1440 × 900                                                                               |
| Design screenshots height                                                                  | Fixed 900 px                                                                 | App fills 1040 px                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The design's `Radar.dc.html` hard-codes a 900 px height; only width follows the window                                  |
| Sidebar vibrancy                                                                           | CSS backdrop blur over blobs (simulating macOS)                              | Same on Windows 10; Mica on Windows 11 22H2+ (untested); macOS vibrancy (untested)                                                                                                                                                                                                                                                                                                                                                                                                                   | Native material where the OS has one                                                                                    |
| Font                                                                                       | SF Pro (system) with Inter fallback                                          | Inter, bundled via `@fontsource/inter`                                                                                                                                                                                                                                                                                                                                                                                                                                                               | SF Pro is unavailable on Windows; Inter is the design's own fallback. The design renders with Inter on this machine too |
| Mono font                                                                                  | `ui-monospace, 'SF Mono', Menlo, monospace`                                  | Adds `Consolas` before `monospace`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Closest Windows equivalent                                                                                              |
| Shortcut labels                                                                            | ⌘K, ⌘R                                                                       | `Ctrl K`, `Ctrl R` on Windows/Linux, ⌘ on macOS                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Platform convention                                                                                                     |
| Keyboard focus ring                                                                        | Buttons: 3 px `--acs` (10% accent)                                           | 3 px accent at 45% (`shadow-focus-strong`)                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The design's ring is too faint to meet "visible focus" on light surfaces                                                |
| Toolbar                                                                                    | Shortcuts (keyboard) button; list/grid toggle on Opportunities               | Not shown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | No shortcuts overlay or grid view exists yet; only working controls are shown                                           |
| Scan status                                                                                | "Last scan 14 min ago", "Next in 46 min · 31 sources", green dot             | Real states from the run log: "No scans yet · 6 sources ready" (gray), "Scanning 2 of 6 sources · 1 new result so far" with a progress bar (blue, pulsing), "Last scan 15 min ago · 6 sources · 12 new" (green; pill "Up to date" for 12 h), "Last success 3 days ago" / "Last scan failed" (red, after 48 h or when every source failed). No "Next in": there is no scheduler yet                                                                                                                   | Honest data; SPEC section 8 heartbeat (red after 48 h)                                                                  |
| Sidebar counts                                                                             | 12 new, 3 due, 2, 1, 1 (fixed sample values)                                 | Real counts, same rules as each page: Opportunities = new since the last visit (accent "N new"), Deadlines = the Due soon column (amber "N due"), Pipeline = follow-ups due (amber), Programs = pages changed and not reviewed (gray), Sources = enabled sources whose last fetch failed or that returned nothing 3 runs in a row (red). No badge when there is nothing to report; screen readers hear "3 follow-ups due". Refreshed on navigation, after scans and edits, on focus and every minute | Honest data                                                                                                             |
| Settings: profile card, Desktop notifications, Telegram, Erase                             | Present                                                                      | Left out; the Data section (Backups folder with Open / Choose… / Back up now, Data export with Export JSON / Export CSV) is built                                                                                                                                                                                                                                                                                                                                                                    | No Telegram or alert channels yet; erasing everything is irreversible and not in the SPEC, so it waits                  |
| Settings: Search mode, Roles, Regions, Remote preference, Grade, Scan interval, Appearance | Not in the design's Settings screen                                          | Added as rows in the same grouped-list style (tiles from the design's tile palette)                                                                                                                                                                                                                                                                                                                                                                                                                  | Required by the brief and SPEC; built only from existing tokens and components                                          |
| Settings descriptions                                                                      | "Hold notifications, deliver a summary after"; "Runs scans in the menu bar…" | "Hold notifications during these hours"; "Start Radar in the tray when you sign in" (+ "Not applied in development builds" when unpackaged)                                                                                                                                                                                                                                                                                                                                                          | Don't promise behavior that doesn't exist; Windows wording                                                              |
| Grade                                                                                      | Not in design                                                                | Text field + dashed "Unverified" badge (the design's "Expected, unconfirmed" style)                                                                                                                                                                                                                                                                                                                                                                                                                  | Brief: raw "15/20", shown as unverified                                                                                 |
| Error toast                                                                                | Only success toast designed                                                  | Red × variant, 6 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Never fail silently                                                                                                     |
| Motion                                                                                     | Drawer spring 300/30, popover spring 400/32                                  | CSS curves: drawer `cubic-bezier(.32,.72,0,1)` 300 ms; popover `cubic-bezier(.2,.9,.3,1.15)` 180 ms                                                                                                                                                                                                                                                                                                                                                                                                  | CSS has no spring physics; curves approximate them                                                                      |
| Back/forward                                                                               | Present                                                                      | Present and working (in-app history; Alt+←/→)                                                                                                                                                                                                                                                                                                                                                                                                                                                        | —                                                                                                                       |
| Toolbar bottom hairline under controls                                                     | n/a                                                                          | Native controls overlay is 51 px (1 px shorter than the toolbar)                                                                                                                                                                                                                                                                                                                                                                                                                                     | Keeps the hairline continuous under the controls                                                                        |
| Opportunities data                                                                         | Sample rows (148 open, 12 new)                                               | Real rows from SQLite; none until scanning exists. Development builds can load a 17-row sample fixture (`fixtures/sample-opportunities.json`) and remove it; a line under the title says it is sample data                                                                                                                                                                                                                                                                                           | No scanner yet; invented data is never shown as real                                                                    |
| Verdict thresholds                                                                         | Drawer says "Apply threshold is 75"; a 79 is Maybe                           | Verdicts follow SPEC (Apply ≥ 65, Maybe 40–64, Skip < 40, unclear eligibility = Needs review); the drawer says "Apply at 65 or more"                                                                                                                                                                                                                                                                                                                                                                 | SPEC section 6 is the rule; ring colors keep the design thresholds (75/55)                                              |
| "Add manually" button                                                                      | In the header                                                                | Left out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Manual entry arrives with M2 sources; no controls that do nothing                                                       |
| "Remote Europe" view, "+" (custom views)                                                   | In the view bar                                                              | "Remote" view (remote type only); no "+"                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Regions are not stored per opportunity yet; custom views come later                                                     |
| Country filter                                                                             | "Country"                                                                    | "Location" (the stored location text)                                                                                                                                                                                                                                                                                                                                                                                                                                                                | No country column yet                                                                                                   |
| List/grid toggle in the toolbar                                                            | Shown on Opportunities                                                       | Left out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | No grid view designed or built                                                                                          |
| Pipeline: Import CSV, edit drawer                                                          | Not in the design (no edit screen; rows only change status)                  | Import CSV button next to Add entry; a drawer with a form edits every field                                                                                                                                                                                                                                                                                                                                                                                                                          | SPEC 10 asks for the CSV importer; Add entry and dates need somewhere to be typed                                       |
| Pipeline follow-up "done"                                                                  | Done when the follow-up was sent                                             | Done when its date passed and the row moved on (no per-follow-up sent flag yet)                                                                                                                                                                                                                                                                                                                                                                                                                      | The data model stores follow-up dates, not whether each was sent                                                        |
| Deadlines row actions                                                                      | Bell and "⋯" icons (no defined behaviour)                                    | Bell shows the reminder state (on, off, done); "⋯" opens the link or deletes a manual deadline                                                                                                                                                                                                                                                                                                                                                                                                       | No controls that do nothing                                                                                             |
| Deadlines list groups                                                                      | This week / Later in November / December – March                             | Overdue / This week / Next 30 days / Later                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Works for any month and shows overdue items                                                                             |
| Deadlines default view                                                                     | Month                                                                        | List (the choice is remembered)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Most deadlines are months apart; the list shows them all at once                                                        |
| Programs: "Next cycle" row, edit button, status, Check now feedback                        | Card shows typical window, last cycle, next check; no edit                   | Adds a Next cycle row (the dates reminders use), a pencil button opening an edit drawer, the status in the subtitle, and a toast for every check                                                                                                                                                                                                                                                                                                                                                     | Dates and status must be editable somewhere; every action is confirmed                                                  |
| Sources: Test all, "Inbox connected", selectors, RSS / email / manual groups               | Present                                                                      | Left out; groups appear only when such sources exist; Add source offers Ashby boards and watched pages                                                                                                                                                                                                                                                                                                                                                                                               | Scan now already fetches everything; no RSS, email or careers-page adapter exists yet, so no controls that do nothing   |
| Outreach editing                                                                           | Body edited inline with highlighted merge fields                             | Fields mode is a form of the template's fields; the text itself is edited in the Templates drawer                                                                                                                                                                                                                                                                                                                                                                                                    | Values per organization stay separate from the shared wording                                                           |
| Rules: include / exclude keywords, nine weights                                            | Two keyword lists and nine sliders                                           | Role groups with their own points and keywords, 14 weights matching Radar's rules, exclude words, stack keywords, watchlist; Save and re-score / Discard when edited                                                                                                                                                                                                                                                                                                                                 | The page edits the real rule set (seeds/rules.json shape); every control maps to a rule                                 |
| Drawer reminders timeline (30/14/7/2 days)                                                 | In the deadline card                                                         | Left out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Reminders arrive in M5; showing them now would promise notifications                                                    |
| Dismiss dialog                                                                             | "You can restore them for 30 days", "Don’t ask again" checkbox               | "You can undo right after from the notification"; no checkbox                                                                                                                                                                                                                                                                                                                                                                                                                                        | Undo is what exists; there is no Dismissed view or saved preference yet                                                 |
| Org avatar colors and initials                                                             | Hand-picked hue per company                                                  | Hue derived from the name; initials by rule (Hugging Face → HF, InstaDeep → ID, MBZUAI → MB)                                                                                                                                                                                                                                                                                                                                                                                                         | Works for any organisation                                                                                              |
| Single-row x and s                                                                         | Toast only                                                                   | Apply immediately with a toast; Dismiss offers Undo                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Same as the design, plus Undo                                                                                           |
| Space on a row                                                                             | Not in the design                                                            | Checks or unchecks the cursor row                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Keyboard-only multi-select                                                                                              |
| "of 100" caption                                                                           | 10 px                                                                        | 10.5 px (`micro`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Nearest type token                                                                                                      |
| Lock screens, toolbar Lock button                                                          | Not in the design                                                            | A split login window after the user's sign-in design (form on the left; on the right a panel with a rotating tip, Radar's icon as stacked tiles and blurred color blobs) for Set up Radar, Save your recovery key, Welcome back / Use your recovery key and an error screen (see "Lock screens"); a padlock button at the right of the toolbar                                                                                                                                                       | The database is encrypted and opening it needs the password; built from existing tokens and components                  |
