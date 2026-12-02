# Design System — X Algorithm

## Visual World & Mode

**Mode:** Operate (Extension workspace, native X timeline tab, quick configuration drawer, and toolbar popup).
**Design Posture:** Native-grade precision instrument matching X's own engineering language—clean hairlines, tabular numbers, zero generic AI gradients, zero decorative glows.

## Surface & Color Tokens

Three synchronized themes (`data-xa-theme="dark" | "dim" | "light"`), automatically matched to X's active theme or user preference:

| Token | Lights Out (`dark`) | Dim (`dim`) | Crisp Paper (`light`) | Role |
|---|---|---|---|---|
| `--xa-bg` | `#000000` | `#15202B` | `#FFFFFF` | Primary canvas |
| `--xa-surface` | `#16181C` | `#1E2732` | `#F7F9F9` | Cards, boxes, controls |
| `--xa-border` | `#2F3336` | `#38444D` | `#EFF3F4` | 1px hairline elevation |
| `--xa-text` | `#E7E9EA` | `#F7F9F9` | `#0F1419` | Primary ink |
| `--xa-text-secondary` | `#71767B` | `#8B98A5` | `#536471` | Secondary metadata |
| `--xa-accent` | `#1D9BF0` | `#1D9BF0` | `#1D9BF0` | Active selection, primary CTA |
| `--xa-positive` | `#00BA7C` | `#00BA7C` | `#00875A` | Mutuals, max boost, known geo |
| `--xa-warn` | `#F59E0B` | `#F59E0B` | `#B45309` | Soft demote, collapsed ragebait |
| `--xa-danger` | `#F4212E` | `#F4212E` | `#DC1E2A` | Suppression (0), strict exclusion |

## Typography

- Primary stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`
- Monospace (country ISO codes, shareable preset tokens): `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
- Numerals: `font-variant-numeric: tabular-nums` (`xa-tabular`) on all sliders, post scores, analytics deltas, and engagement counters.

## Signature Components

1. **On/Off Filter Control (`#x-algorithm-filter-toggle`)**: A compact pill beside the For You / Following tabs. Muted dot and `Off` when paused; solid X Sky dot, `On` label, and hidden-post count when active. One click toggles the whole extension.
2. **Five-section Popup**: The extension window itself holds five tabbed sections — Feed, Countries, Filters, Ranking, More — so every control is reachable without opening another page. The Feed section leads with the master On/Off and Freeze switches.
3. **Before vs. After Composition Diff Table (Dashboard)**: Optional advanced surface contrasting the raw X pool against the personalized result.

## Motion Grammar

- Strong custom ease-out: `--xa-ease-out: cubic-bezier(0.23, 1, 0.32, 1)` (120–180ms).
- Drawer transition: `--xa-ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` (240ms).
- Tactile button press: `transform: scale(0.97)` on `:active`.
- Popovers originate at trigger (`transform-origin: top right`, entering from `scale(0.95)` + `opacity: 0`).
- All non-essential transforms respect `@media (prefers-reduced-motion: reduce)` and hover transforms are gated by `@media (hover: hover) and (pointer: fine)`.
