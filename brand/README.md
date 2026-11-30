# Deployer brand

The mark, the wordmark and the app icons for the v2 surfaces (setup, API console, dashboard), in the
dashboard's own palette (`apps/dashboard/DESIGN.md`, "shipping-yard").

Everything here is generated from one file of geometry:

```bash
python3 brand/build.py    # needs rsvg-convert and ImageMagick (convert)
```

It writes the SVGs in this folder, the PNG/ICO exports in `exports/`, and the React component
`packages/ui/src/dashboard/misc/logo.tsx`. Change `build.py`, never the outputs.

## The idea

A **D built like signage**: a straight stem (the dashboard's rail) and a rounded bowl (the colour of
"live"). The wordmark is the same D followed by condensed capitals with flat terminals. The app icon is that
letter alone. The wordmark is drawn, not typeset, so it never depends on a font loading.

## Colour

| Role | On Paper / Concrete | On Ink |
|------|---------------------|--------|
| Stem and word | Ink `#16201D` | Paper `#F7F8F5` |
| Bowl ("live") | Container `#1E6B61` | Container, dark `#4FA596` |

**No orange.** In this system Safety orange means "in motion" and nothing else; the logo is never in motion.
Do not recolour, outline, add a gradient or a shadow.

## Files

| File | Use |
|------|-----|
| `logo.svg`, `logo-on-ink.svg`, `logo-mono.svg` | The wordmark. Mono takes `currentColor`. |
| `mark.svg`, `mark-on-ink.svg`, `mark-mono.svg` | The D alone. |
| `icon.svg` | App icon, 512, Ink tile with rounded corners. |
| `icon-maskable.svg` | Full-bleed for adaptive icons; the D stays inside the safe zone. |
| `apple-touch-icon.svg` | Full-bleed, larger D (Apple rounds the corners itself). |
| `favicon.svg` | Heavier strokes and a bigger D, because at 16px a stem is two pixels wide. |
| `exports/` | PNG at 16/32/48 (+ `favicon.ico`), 180, 192, 512, maskable 192/512, and the lockups. |

In the apps use `Logo` / `Mark` from `@deployer/ui/dashboard`: `tone="on-ink"` on surfaces that are Ink in both
themes (the rail, the sign-in panel), `tone="auto"` elsewhere (it follows the theme).

## Rules

- Smallest wordmark: 16px tall. Smallest mark on its own: 12px tall. Below that use the favicon cut.
- Clear space: one stem width (17% of the wordmark's height) on every side.
- On Ink, Paper or Concrete only. Never on a photo or on a coloured fill.
