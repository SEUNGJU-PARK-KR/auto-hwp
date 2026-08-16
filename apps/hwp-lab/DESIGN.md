# auto-hwp Lab Design System

This is an extraction of the existing app shell. It records existing behavior only; new model/provider surfaces must reuse these tokens and primitives rather than introduce a second visual language.

## 1. Atmosphere & Identity

The lab is a quiet document studio: dense when an editor is open, calm and layered when visitors orient themselves. Its signature is the contrast of a stable white document page against restrained violet-lit studio chrome, with light and dark themes sharing one semantic token vocabulary.

## 2. Color

### Palette

| Role | Token | Dark | Light | Usage |
|---|---|---|---|---|
| Page | `--ah-bg` | `#07090d` | `#f5f6fb` | App background |
| Elevated chrome | `--ah-bg-elev` | `#0a0d13` | `#ffffff` | Header and sticky chrome |
| Glass chrome | `--ah-bg-blur` | `rgba(10, 13, 19, 0.82)` | `rgba(255, 255, 255, 0.86)` | Sticky site header |
| Atmosphere | `--ah-glow-1`, `--ah-glow-2`, `--ah-grid` | violet/blue/grid alpha | violet/blue/grid alpha | Landing background only |
| Surfaces | `--ah-surface`, `--ah-surface-2`, `--ah-surface-3`, `--ah-surface-btn`, `--ah-surface-hover` | glass/solid/input/button/hover | white/white/pale/button/hover | Cards, controls, wells |
| Borders | `--ah-line`, `--ah-line-2`, `--ah-line-3`, `--ah-line-4` | `#1e2532` to `#3a4356` | `#e4e7f0` to `#b9c1d4` | Dividers and control edges |
| Text | `--ah-fg`, `--ah-fg-strong`, `--ah-fg-soft`, `--ah-muted`, `--ah-dim` | `#e6e9ef` to `#5c6470` | `#1c2130` to `#79819a` | Body through metadata hierarchy |
| Accent | `--ah-accent`, `--ah-accent-ink`, `--ah-accent-ink-2`, `--ah-accent-wash`, `--ah-accent-line`, `--ah-accent-edge` | `#7c3aed` violet family | `#6d28d9` violet family | Interactive emphasis, focus, selected state |
| Status | `--ah-ok`, `--ah-warn`, `--ah-danger` | `#6ee7b7`, `#fcd34d`, `#fca5a5` | `#047857`, `#92600a`, `#b91c1c` | Success, caution, error |
| Document and depth | `--ah-paper`, `--ah-shade-1`, `--ah-shade-2`, `--ah-shadow-page`, `--ah-shadow-card`, `--ah-shadow-doc`, `--ah-panel-shadow`, `--ah-shadow-accent` | white paper plus studio shadows | white paper plus cool shadows | Document separation and overlays |

No new raw colors belong in feature CSS. The paper remains `--ah-paper` in both themes.

## 3. Typography

The existing stack is `-apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`; monospace examples use the browser UI monospace stack. Existing scale: 44px clamped page heading, 30px minimum page heading, 20px section heading, 16px lead, 14px body, 13px control text, 12px metadata, and 11px kickers. Headings use strong foreground and tight negative tracking; body copy uses 1.55–1.8 line-height for Korean readability.

## 4. Spacing & Layout

The existing rhythm is a 4px base unit with common steps of 4, 8, 10, 12, 14, 16, 20, 24, 32, 42, 54, and 88px. Site pages use `min(860px, calc(100% - 40px))`; the shared footer uses 1080px. The header is 54px high and horizontally scrolls navigation instead of clipping it. At 720px the brand subtitle folds; at 620px privacy-card controls stack; at 760px footer columns compress; at 960px the editor side panel becomes an overlay.

## 5. Components

### SiteHeader
- **Structure:** logo link, horizontal navigation, spacer, GitHub ghost link, theme toggle.
- **States:** muted navigation default; token-based hover; violet wash current page; visible focus supplied by the contained interactive controls.
- **Layout:** sticky 54px shell with overflow-safe navigation. The logo is the home action, so it is not duplicated as a nav item.
- **Accessibility:** semantic `header` and labelled `nav`; decorative seal has empty alt text.

### Privacy-card (`.controlBox`)
- **Structure:** explanatory text group plus one action; this is the privacy-card visual language used for consent or local-data choices.
- **States:** `--ah-surface` default, `--ah-surface-hover` hover, border-token focus/active treatment, and stacked mobile layout.
- **Layout:** flex row with 20px gap and 15–16px inner padding; stack at 620px rather than squeezing controls.
- **Accessibility:** action is a real button with readable title/body hierarchy and keyboard focus.

### Document studio surfaces
- **Structure:** elevated chrome, canvas, always-white paper, and token-based card/panel layers.
- **States:** status uses the existing success/warn/danger tokens; loading and disabled copy stays muted rather than changing layout.
- **Layout:** desktop editor uses a persistent shell; narrow editor retains the paper canvas and collapses the inspector into a 40px rail.

## 6. Motion & Interaction

Existing interactive transitions use 150ms color/background/border changes. The toast enters with a 220ms `transform`/`opacity` animation and is disabled by `prefers-reduced-motion`. New work may animate only opacity, transform, or filter and must preserve the same reduced-motion behavior.

## 7. Depth & Surface

The project uses a mixed strategy: tokenized one-pixel borders establish ordinary hierarchy, while `--ah-shadow-card`, `--ah-shadow-doc`, and `--ah-shadow-page` reserve stronger depth for panels and white document paper. Dark cards may be translucent; light cards stay white with borders and restrained cool shadows. The violet accent is functional, not decorative.

## 8. Accessibility Constraints & Accepted Debt

Target WCAG 2.2 AA: use the established foreground hierarchy, retain visible focus, preserve keyboard semantics, and respect reduced motion. Content must reflow at the existing narrow breakpoints instead of relying on clipped controls. Accepted debt: the existing app has no standalone primitive showcase; this document is an extraction baseline, and any new reusable visible primitive must add real browser QA before it becomes a design-system rule.
