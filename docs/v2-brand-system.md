# whatimado v2 brand system

Canonical reference for the v2 shell (`/app.html`). Source of truth for tokens: `css/v2/tokens.css`. Surfaces: `css/v2/text-box.css`.

## Text Box (signature shape)

Every framed control uses **three rounded corners and one straight corner**. The straight corner encodes role:

| Variant | CSS class / token | Straight corner | Used for |
|---------|-------------------|-----------------|----------|
| Chrome | `--v2-btn-radius` / `.v2-text-box--chrome` | Top-left | Buttons, logo wordmark, active-path panel, advisor bubbles |
| Prompt | `--v2-prompt-radius` / `.v2-text-box--prompt` | Top-right | Composer textarea, user message bubbles |
| Response | `--v2-response-radius` | Top-left | Same as chrome; advisor/system replies |
| Shell | `.v2-text-box--shell` | Top-left | Sidebar rail, main `whatimado-frame` outer panel |
| Shell (right) | `.v2-text-box--shell-right` | Top-right | Resources rail |

Do not revert chrome controls to full pill or uniform radius without an explicit brand change.

## Color palette

| Token | Value | Role |
|-------|-------|------|
| `--v2-bg` | `#060a0c` | Page base |
| `--v2-bg-gradient` | teal radial | Atmospheric depth |
| `--v2-teal` | `#2ee8d6` | Primary accent, prompt fill, links |
| `--v2-teal-dim` | `#1a9e92` | Muted teal, labels |
| `--v2-neon-teal` | `#42fff0` | Border glow |
| `--v2-yellow` | `#f5d547` | Hero headline, section labels, wordmark **WHAT** |
| `--v2-yellow-bright` / `--v2-yellow-dim` | gradient ends | Hero + logo depth |
| `--v2-text` | `#e8f4f2` | Body on dark |
| `--v2-brand-do` | `#2f6660` | Wordmark **DO** — deep teal, separates from **IMA** |
| `--v2-text-muted` | `#8aa8a3` | Secondary copy |
| `--v2-border` | neon teal ~48% | Solid frames |
| `--v2-border-dashed` | neon teal ~32% | Dashed panels (undo, paths) |
| `--v2-frame-bg` | `rgba(4,12,14,0.92)` | Text Box fill |

### Wordmark segments (all caps)

- **WHAT** — yellow (`--v2-yellow`), weight 400  
- **IMA** — teal (`--v2-teal`), weight 500  
- **DO** — deep teal (`--v2-brand-do`), weight 500  

Logo sits inside a **Text Box chrome** frame.

## Typography

| Token | Stack | Use |
|-------|-------|-----|
| `--v2-font` | Inter | Body, composer input text, descriptions |
| `--v2-font-hero` | Montserrat → Avenir Next → Avenir | Hero title, subtitle, buttons, titles, map node labels, wordmark |

- **Hero title**: Montserrat 300, uppercase, wide tracking, yellow gradient  
- **Hero subtitle**: Montserrat 400, sentence case, muted  
- **Chrome (buttons, labels)**: Montserrat, uppercase  

Google Fonts load: Inter 400–700, Montserrat 300–500.

## Map constellation (look + physics)

Visual tokens (`css/v2/map-canvas.css`, `css/v2/tokens.css`):

- Node radii: `--v2-map-node-lg` (8.5), `--v2-map-node-sm` (4.25); support nodes scaled 0.5× visually  
- Drift: `--v2-map-drift-duration` 11s ambient float  
- Connectors: teal dashed, `stroke-width: 0.65`  
- Anchor node: yellow fill + soft blurred aura (SVG filter, no scale ring)  
- Ghost layer opacity: `--v2-map-ghost-opacity` 0.28  
- Labels: hero font, uppercase, 7px SVG text  

Physics (`js/v2/components/whatimado-map.js` — keep in sync with this doc):

- **Drag**: commit drift to base on pointerdown; continuous drift anchor during drag  
- **Glide**: release velocity × `GLIDE_VEL_SCALE` (0.52), friction 0.905, min speed 0.06  
- **Bounds recovery**: out-of-frame nodes ease back with `BOUND_PULL` 0.14; glide damped at edges  
- **View band**: 800×240 SVG; padding from `getMapBounds()`  

## Neon frames

- Border-only pulse/sweep on prompt frame + rails (`css/v2/neon-frames.css`, `js/v2/neon-shine.js`)  
- Left rail must not get `position: relative` on the rail itself (sidebar stability)  

## Layout anchors

- Default frame top: `--whatimado-frame-top-default` 42vh (dynamic via `--whatimado-frame-top`)  
- Minimum map band when frame grows: `--v2-map-min-band` 28vh  
- Frame anchor moves up as chat content grows (`whatimado-frame._syncAnchorToContent`)  
- Dual sidebar inset: `--v2-sidebar-offset` on left and right when resources rail is visible  
- Kicker reserve under map: `--v2-kicker-reserve`  
- Center columns: `--v2-center-gutter`; chat/home widths per `layout-intent` rule  

## Spacing and type-group rules (all surfaces)

- **One pad.** Every object (text, map, frame) in a stacked group is separated by the same pad. No object touches another, and no pad is a leftover.
- **Groups hold proportion.** Text that belongs together (label, title, subtitle) is one group. It scales as a unit, so the type ratios between its members never change.
- **Legibility floor.** A group may scale up to fill its space. It may not scale below its floor. If the space is too short, the neighbouring frame moves, not the type.
- **Colour, case, tracking and weight stay as authored.** Scaling a group changes size only.
- Pad token: `--v2-home-group-pad` (`1rem`, `css/v2/tokens.css`). Layout widths stay per the `layout-intent` rule.

## Design states (saved versions)

A design state is saved here once it is concluded. Each entry names what was decided and where it lives. New versions of a state are added as a new row; old rows stay as history.

### Mobile home type group

| Version | Date | State |
|---------|------|-------|
| V1 `mobile-home-type-group` | 2026-12-01 | DEMO label, Path Finder title and subtitle are one group. The group fills the band between the YOU node aura and the prompt frame. Pad is `--v2-home-group-pad` (16px) between menu, map titles, YOU, DEMO, title, subtitle and frame. Scale floor 1.05, cap 1.12 of the authored sizes (390px phone: demo 16.8px, title 23.3px, subtitle 13.1px). |

V1 details:

- **Type authored sizes** (`css/v2/mobile.css`): demo `1rem`, title `clamp(1.23rem, 5.7vw, 1.58rem)`, subtitle `clamp(0.72rem, 3.2vw, 0.84rem)`. Group scale is `--v2-home-compact-scale`.
- **Map.** Zoom is limited by width so STABILIZE and EXPLORE stay on screen (30px dot margin). The graph top sits one pad under the menu, measured to the Mission title. The frame-dock controller predicts where the YOU aura lands (`predictOpenHomeAuraBottom`) and places the group under it.
- **Frame.** If the band is too short for the floor scale, the prompt frame moves down into the empty screen below it. Typed text stays visible with the keyboard open.
- **Files.** `js/v2/dock/frame-dock-controller.js` (`_applyOpenHomeCompactMobile`), `js/v2/map/pan.js` (`openHomeGroupFit`), `css/v2/mobile.css` (three-quarter rules), `css/v2/tokens.css`.
- **Known limit.** On a 667px-tall phone with a tall keyboard the prompt frame can cover part of the group while typing. The group is intact when the keyboard closes.

### Chat replies and mobile typing

V2 `chat-typing` · 2026-12-22

- In main and task chat, show loading dots while waiting for the advisor. Display the complete reply as one message as soon as it arrives.
- Keep the existing advisor and prompt corner treatments. On mobile, reserve a separate row for the focused composer and leave 0.75rem of breathing room at each edge of the scrollable transcript. A long reply ends with its closing lines in view. Long drafts scroll within the input.
- The keyboard changes the space available for chat, not the selected snap or the map camera. See `js/v2/dock/mobile-keyboard.js`, `css/v2/mobile.css` and `js/v2/ui.js`.

### Map zoom and titles

V1 `map-zoom-overview` · 2026-12-26

- Default framing stays the current 3/4 neighborhood. Pinch or wheel can zoom out to `ZOOM_OVERVIEW_MIN` (0.06) so the whole node map can sit in the band, and so any state can shrink the map.
- Titles keep an 8px pad from their dots and from each other. After pan or zoom, overlapping or crowded roadmap titles are nudged apart, and stay near their own dots. At the fitted zoom, titles keep their current size. Zoomed out, they shrink with the map. On the landing map, a title that still collides after a deep zoom-out is hidden so the words do not stack.
- Files: `js/v2/map/constants.js`, `js/v2/map/callouts.js`, `js/v2/components/whatimado-map/index.js`.

## Files map

| Concern | Files |
|---------|--------|
| Tokens | `css/v2/tokens.css` |
| Text Box utility | `css/v2/text-box.css` |
| Shell / sidebar / frame / resources | `css/v2/shell.css`, `sidebar.css`, `resources.css`, `frame.css` |
| Map | `css/v2/map-canvas.css`, `js/v2/components/whatimado-map.js` |
| Entry | `app.html`, `js/v2/app.js` |
