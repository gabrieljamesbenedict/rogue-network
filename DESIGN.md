---
name: Rogue Network Design System
version: 1.0.0
aesthetic: Field Radio / Technical Utility
platforms: [web, desktop, mobile]
themes: [light, dark]
accent: Deep Signal Cobalt (#1E5A78 light / #5CA4C8 dark)
fonts:
  sans: IBM Plex Sans
  mono: IBM Plex Mono
---

# Rogue Network — Design Specification (`DESIGN.md`)

Rogue Network is a private, local-first, peer-to-peer messaging client running across Web, Desktop (Electron + Bare), and Mobile (React Native + Bare). Because every message is cryptographically verified and synced directly between devices without a central server, the interface must communicate **clarity, provenance, and restraint**—never marketing polish or decorative noise.

---

## 1. Aesthetic Direction: Field Radio / Technical Utility

- **Visual Metaphor:** A calibrated field radio or laboratory instrument—warm archival paper in daylight, deep matte carbon at night, hairline dividers instead of stacked cards, and monospaced telemetry only where precision matters (fingerprints, room codes, timestamps, peer counts).
- **Hierarchy Strategy:** Separation is achieved with `1px` hairline borders, subtle surface-value shifts (`canvas` → `sidebar` → `elevated`), and typographic weight/color contrast—never nested cards or drop-shadow stacks.
- **Accent Discipline:** Deep Signal Cobalt (`--accent`) is reserved strictly for primary actions, active keyboard focus rings, unread/active selection indicators, and links (`<= 10%` of viewport area).
- **Zero-Slop Blocklist (Strictly Forbidden):**
  - Purple/indigo gradients, dark-mode radial glows, emerald-on-dark neon, cream + terracotta palettes.
  - Glassmorphism (`backdrop-filter: blur(...)`) over flat backgrounds.
  - `Inter`, `Roboto`, `Arial`, `Space Grotesk`, `Geist`, gradient-clipped text, single italic serif words in headings, or ALL-CAPS dot eyebrows.
  - Cards-inside-cards, `border-l-4` colored left stripes, `hover:scale-*`, `transition-all`, decorative pulsing status dots.
  - Raw emojis as UI/navigation icons, verb-less sparkle icons, buzzword copy (*"Elevate"*, *"Seamless"*, *"Next-Gen"*), and fake personas/stats.

---

## 2. Design Tokens (`packages/ui/src/styles/tokens.css`)

All colors use `oklch()` with subtle neutral tinting (warm paper/stone in light mode; cool slate-carbon in dark mode). Every muted text and status token meets or exceeds **WCAG 2.1 AA (`>= 4.5:1`)** against its paired surface.

### Color Roles

| Token | Light (Default) | Dark (`[data-theme="dark"]` / OS dark) | Role & Min Contrast |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F6F5F1` (`oklch(0.968 0.006 95)`) | `#131517` (`oklch(0.194 0.007 248)`) | Primary message stream canvas |
| `--bg-sidebar` | `#ECEAE3` (`oklch(0.935 0.009 92)`) | `#1A1D21` (`oklch(0.230 0.009 252)`) | Room list sidebar & secondary chrome |
| `--bg-elevated` | `#FFFFFF` (`oklch(1 0 0)`) | `#21252B` (`oklch(0.264 0.011 255)`) | Inputs, modals, popovers, active cards |
| `--bg-hover` | `#E3E0D7` (`oklch(0.905 0.011 90)`) | `#2A2F37` (`oklch(0.306 0.013 255)`) | Row hover & subtle control hover |
| `--ink-primary` | `#191A1C` (`oklch(0.215 0.006 255)`) | `#ECEDF0` (`oklch(0.943 0.004 258)`) | Primary body & headings (`>= 12.6:1`) |
| `--ink-muted` | `#575A60` (`oklch(0.468 0.011 260)`) | `#9BA1AA` (`oklch(0.708 0.014 256)`) | Timestamps, metadata, hints (`>= 5.7:1`) |
| `--border-subtle` | `#D9D6CE` (`oklch(0.872 0.010 92)`) | `#2B3038` (`oklch(0.308 0.013 255)`) | Pane dividers, hairline rules |
| `--border-strong` | `#C4C0B6` (`oklch(0.805 0.012 90)`) | `#3B414B` (`oklch(0.376 0.015 255)`) | Input borders, button outlines |
| `--accent` | `#1E5A78` (`oklch(0.458 0.088 232)`) | `#5CA4C8` (`oklch(0.702 0.095 228)`) | Primary CTA, focus ring, links (`>= 6.2:1`) |
| `--accent-hover` | `#164760` (`oklch(0.388 0.080 232)`) | `#72B4D6` (`oklch(0.758 0.092 228)`) | Primary CTA hover state |
| `--accent-ink` | `#FFFFFF` (`oklch(1 0 0)`) | `#0E1A22` (`oklch(0.205 0.025 235)`) | Label on `--accent` button (`>= 7.3:1`) |
| `--status-connected` | `#2C6B4F` (`oklch(0.482 0.082 158)`) | `#6DB893` (`oklch(0.732 0.085 158)`) | Active Noise-encrypted peer link (`>= 5.7:1`) |
| `--status-syncing` | `#8A5A12` (`oklch(0.515 0.112 72)`) | `#D4A14D` (`oklch(0.745 0.118 76)`) | Queued / reconciling offline log (`>= 5.4:1`) |
| `--status-error` | `#A63232` (`oklch(0.485 0.145 25)`) | `#E07070` (`oklch(0.675 0.140 22)`) | Transport failure / destructive action (`>= 5.7:1`) |

### Spacing, Radii & Motion

- **Spacing Scale (`4px` / `8px` grid):** `--space-1` (`4px`), `--space-2` (`8px`), `--space-3` (`12px`), `--space-4` (`16px`), `--space-5` (`20px`), `--space-6` (`24px`), `--space-8` (`32px`), `--space-10` (`40px`), `--space-12` (`48px`). Tighter spacing groups related elements (e.g., sender + timestamp = `8px`); wider spacing separates distinct blocks (e.g., message groups = `16px`).
- **Concentric Radii (`inner <= outer - padding`):**
  - `--radius-xs: 2px` (inline code, `<kbd>`)
  - `--radius-sm: 4px` (buttons, inputs, inner elements inside `8px` containers)
  - `--radius-md: 8px` (message blocks, banners, popovers)
  - `--radius-lg: 12px` (modals, sheets; padded `>= 16px` so `4px`–`8px` children nest concentrically)
  - `--radius-full: 9999px` (static status dots, monogram badges)
- **Motion:** Only `opacity` and `transform` are animated (`--duration-fast: 140ms`, `--duration-normal: 200ms`, `--ease-out: cubic-bezier(0.16, 1, 0.3, 1)`). Under `@media (prefers-reduced-motion: reduce)`, all durations collapse to `0.01ms`.

---

## 3. Typography Rules

- **Primary UI & Body (`--font-sans`):** `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
- **Technical Telemetry (`--font-mono`):** `'IBM Plex Mono', ui-monospace, 'SFMono-Regular', 'Cascadia Mono', 'Consolas', monospace` — used strictly for peer fingerprints, room invite codes, timestamps, peer counts, and SDP payloads.
- **Fluid Scale (`clamp()`):**
  - `--text-xl`: `clamp(1.25rem, 1.1rem + 0.65vw, 1.625rem)` — onboarding & empty-state headings (`line-height: 1.2`, `text-wrap: balance`)
  - `--text-lg`: `clamp(1.0625rem, 0.98rem + 0.35vw, 1.25rem)` — active room title & modal headings (`line-height: 1.25`)
  - `--text-md`: `1rem` (`16px`) — message stream body & mobile inputs (`>= 16px` prevents iOS Safari auto-zoom)
  - `--text-base`: `0.9375rem` (`15px`) — standard desktop UI copy (`line-height: 1.55`)
  - `--text-sm`: `0.875rem` (`14px`) — sidebar room rows, buttons, secondary descriptions
  - `--text-xs`: `0.75rem` (`12px`) — timestamps, peer count, delivery status, fingerprint chunks
- **Readability Rules:**
  - All numeric telemetry (timestamps, unread counts, peer counts, byte sizes) uses `font-variant-numeric: tabular-nums`.
  - Message bodies cap at `max-width: 65ch` (`--measure-message`) for comfortable scanning on ultra-wide displays.
  - All flex children containing user-supplied names or room titles set `min-width: 0` with `overflow-wrap: anywhere` or single-line truncation.

---

## 4. Layout & Wireframes

### Desktop (`>= 768px`) — Crisp 2-Pane Split

Separated by a `1px solid var(--border-subtle)` hairline. Sidebar is fixed `280px`; main stream takes `1fr` (`min-width: 0`).

```text
+---------------------------+---------------------------------------------------+
| ROGUE NETWORK   [+ Room]  | # field-ops               2 peers  [Pair] [Info]  |
| Identity: 4A9F·C21B  [⚙]  +---------------------------------------------------+
+---------------------------+  [!] Offline — 2 messages queued locally          |
| ROOMS (3)                 +---------------------------------------------------+
| > # field-ops        [2]  |                                                   |
|   ● 2 peers · 14:22       |   ── Today ─────────────────────────────────────  |
|                           |                                                   |
|   # family-sync           |   marta  14:18                                    |
|   ○ 0 peers · Yesterday   |   Confirmed arrival at the north ridge repeater.  |
|                           |   Signal is clean on channel 4.                   |
|   # lab-notes             |                                                   |
|   ● 1 peer  · 09:05       |   you  14:22  [synced]                            |
|                           |   Copy that. Pushing the updated keyfile now.     |
|                           |                                                   |
|                           |   you  14:24  [queued]                            |
|                           |   Standing by for next sync window.               |
+---------------------------+---------------------------------------------------+
| ● Local Key Verified      | [ Write a message to #field-ops…         ] [Send] |
| [Privacy & Boundaries]    |                                                   |
+---------------------------+---------------------------------------------------+
```

### Mobile (`< 768px`) — Single-Pane Switching with Safe-Area Insets

Renders either the **Room List** or the **Active Room** full-width (`100dvh`), respecting `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)`.

```text
+-----------------------------------+    +-----------------------------------+
| (safe-area-top)                   |    | (safe-area-top)                   |
| ROGUE NETWORK           [+ Room]  |    | [<] # field-ops    2 peers  [Info]|
| ID: 4A9F·C21B               [⚙]   |    +-----------------------------------+
+-----------------------------------+    | marta  14:18                      |
| > # field-ops                [2]  |    | Confirmed arrival at the north    |
|   ● 2 peers · 14:22               |    | ridge repeater.                   |
+-----------------------------------+    |                                   |
|   # family-sync                   |    | you  14:22  [synced]              |
|   ○ 0 peers · Yesterday           |    | Copy that. Pushing keyfile now.   |
+-----------------------------------+    |                                   |
|   # lab-notes                     |    +-----------------------------------+
|   ● 1 peer  · 09:05               |    | [ Write a message…       ] [Send] |
+-----------------------------------+    | (safe-area-bottom)                |
| [Privacy & Boundaries]            |    +-----------------------------------+
| (safe-area-bottom)                |
+-----------------------------------+
```

---

## 5. Component Specifications

- **Sidebar Room Item:** Full-width `<button>` (`min-height: 52px`, `padding: 8px 12px`, `border-radius: var(--radius-sm)`). Active state uses `background: var(--bg-elevated)` + `1px solid var(--border-subtle)` and a `2px` cobalt indicator bar inside the row—never a heavy `border-l-4` stripe on a card. Unread badge is monospaced `tabular-nums`.
- **Connection Status Indicator:** Static `8px` circle (`--status-connected`, `--status-syncing`, `--status-error`, or `--ink-muted` for 0 peers) paired with an explicit text label (`2 peers`, `Syncing…`, `Offline`). Never animated/pulsing.
- **Message Row:** Flat, scannable layout (no bubble-inside-card nesting). Sender handle + monospaced timestamp + optional delivery state (`synced` / `queued` / `failed`) on one baseline; message body below capped at `65ch`. Consecutive messages from the same sender within 3 minutes collapse the header to `4px` vertical spacing.
- **Message Composer:** Docked bottom bar separated by `1px solid var(--border-subtle)`. Auto-growing `<textarea>` (`font-size: 1rem` / `16px`, `min-height: 40px`, `max-height: 160px`) + single primary Cobalt `Send` `<button>` (`Enter` sends on desktop, `Shift+Enter` inserts newline; explicit button tap on mobile).
- **Buttons:**
  - *Primary:* `background: var(--accent)`, `color: var(--accent-ink)`. Maximum **one** per view or dialog.
  - *Secondary:* `background: var(--bg-elevated)`, `border: 1px solid var(--border-strong)`, `color: var(--ink-primary)`.
  - *Ghost:* Transparent background, `--bg-hover` on hover.
  - *Destructive:* `background: var(--status-error)`, `color: #FFFFFF` (used only inside confirmation dialogs, never as an unguarded inline button).
- **Icons:** Crisp `16px` or `18px` inline SVGs (`stroke-width: 1.75`, `currentColor`, `aria-hidden="true"`). Always paired with visible text or `aria-label`. Zero emojis in chrome.

---

## 6. Required Edge States & Modals

Every state below must be implemented before shipping—no happy-path-only views.

1. **First-Run Onboarding (No Identity / No Rooms):**
   - Centered single-column sheet (`max-width: 440px`) on `--bg-canvas`.
   - Generates a local Ed25519 identity keypair on-device and displays the truncated fingerprint in `--font-mono` (`4A9F C21B 88D0 E311`).
   - Prompt for a local display handle (editable anytime, never uploaded to a server) + single primary CTA: `Create Identity & Enter`.
2. **Empty Room (Zero Messages):**
   - Inline centered block inside the message stream (not a modal).
   - Displays the room name, copyable invite code in `--font-mono`, current peer count, and two clear actions: `Copy Invite Code` (primary) and `Manual SDP Pair` (secondary) for air-gapped or relay-free WebRTC handshakes.
3. **Offline Queue Banner:**
   - Sticky `1px`-bordered strip directly beneath the room header (`background: var(--status-syncing-bg)`, `color: var(--status-syncing)`).
   - Copy: `Offline — 2 messages queued locally. They will sync automatically when a peer connects.`
   - Individual queued messages show a muted `queued` tag in `--font-mono` and remain editable/deletable before sync.
4. **Error Banner (Transport / Storage Failure):**
   - Sticky strip (`background: var(--status-error-bg)`, `color: var(--status-error)`, `role="alert"`).
   - States the exact cause and recovery action (e.g., `Relay connection dropped. Retry connection` with an inline `Retry` button—never generic `"Something went wrong"`).
5. **Destructive Confirmation Dialog (Leave Room / Clear Local History / Reset Identity):**
   - Native `<dialog>` or `role="alertdialog"` with backdrop `oklch(0.15 0.005 250 / 0.55)` (solid translucent scrim, **no** `backdrop-filter: blur`).
   - Explicitly states irreversible local-first consequences (*"Messages are stored only on your devices. Clearing this room removes local history permanently."*).
   - Focus defaults to `Cancel` (secondary); destructive action (`Delete Local History`) uses `--status-error`.
6. **Manual SDP Pair Modal (Serverless WebRTC / Air-Gapped Handshake):**
   - Two-step progressive flow: **Step 1: Local Offer/Answer** (read-only `--font-mono` `<textarea>` + `Copy Payload` button) → **Step 2: Remote Payload** (paste `<textarea>` + `Connect Peer` primary button).
   - Shows inline validation if pasted JSON/SDP is malformed; disables `Connect Peer` while empty or connecting.
7. **Privacy & Security Boundaries Sheet:**
   - Accessible from the sidebar footer on every screen.
   - Plain-language summary matching the architecture:
     - **Protected:** Noise-encrypted P2P streams, local-only Corestore/Autobase logs, zero central message servers or accounts.
     - **Known Trade-Offs:** Direct UDP/WebRTC peers can observe your IP address unless routed via VPN/relay; Web clients trust the static host; mobile OS suspension uses store-and-sync rather than push servers.
   - Includes local identity fingerprint verification and a one-click theme switch (`System` / `Light` / `Dark`).

---

## 7. Accessibility Checklist

- [ ] **Contrast:** All body, muted, status, and button-label text passes WCAG 2.1 AA (`>= 4.5:1`; large text/UI borders `>= 3:1`) in both Light and Dark themes.
- [ ] **Focus Management:** Every interactive element uses `:focus-visible` with a `2px solid var(--focus-ring)` + `2px` offset; `outline` is never removed without replacement; modals trap focus and restore it to the trigger on `Escape` or close.
- [ ] **Semantic Landmarks:** `<aside aria-label="Rooms">`, `<main>`, `<header>`, `<ul role="list">` for rooms, `role="log" aria-live="polite"` for the message stream, `role="alert"` for error banners, and native `<button>` / `<a>` elements everywhere.
- [ ] **Keyboard Navigation:** Full Tab/Shift+Tab traversal, `Escape` closes modals/sheets, `Enter` sends message in composer (with `Shift+Enter` for newline), and a `.skip-link` jumps directly to the message composer.
- [ ] **Mobile & Zoom:** All inputs are `>= 16px` (`1rem`) to prevent iOS Safari auto-zoom; touch targets are `>= 44×44px` on mobile; layouts remain free of horizontal scroll from `320px` to `2560px` and at `200%` text zoom.
- [ ] **System Preferences:** Respects `prefers-color-scheme: dark` (with `color-scheme: light dark` and explicit `[data-theme]` overrides), `prefers-reduced-motion: reduce`, and `env(safe-area-inset-*)`.
