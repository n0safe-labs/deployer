#!/usr/bin/env python3
"""
Deployer brand: mark, wordmark, lockups and app icons, generated from one source of geometry.

    python3 brand/build.py        # writes the SVGs next to this file and the PNG/ICO exports into exports/

Palette: the dashboard's own tokens (apps/dashboard/DESIGN.md, "shipping-yard"):
    Ink #16201D   Paper #F7F8F5   Container #1E6B61 (on dark: #4FA596)
Safety orange is deliberately absent: in this system orange means "in motion" and nothing else.

The mark is a D built like signage: a straight STEM (Ink or Paper, the dashboard's rail) and a rounded BOWL
(Container, the colour of "live"). The wordmark is drawn, not typeset: condensed signage capitals with flat
terminals, so it never depends on a font loading, and its first letter is the same two-tone D. The app icon
is that letter alone.
"""
from __future__ import annotations

import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent

INK, PAPER = "#16201D", "#F7F8F5"
TONES = {
    # stem, bowl, rest of the word
    "paper": {"stem": INK, "bowl": "#1E6B61", "word": INK},  # on Paper / Concrete
    "ink": {"stem": PAPER, "bowl": "#4FA596", "word": PAPER},  # on Ink (the rail, the app tile)
}


# ── the D ───────────────────────────────────────────────────────────────────
def d_shape(height: float, width: float, stroke: float, radius: float) -> tuple[str, str]:
    """A signage D as (stem_rect, bowl_path). The bowl starts where the stem ends: one letter, two colours."""
    h = stroke / 2
    right = width - h
    top, bottom = h, height - h
    stem = f'<rect x="0" y="0" width="{stroke:g}" height="{height:g}"/>'
    bowl = (
        f'<path d="M{stroke:g},{top:g} H{right - radius:g} A{radius:g},{radius:g} 0 0 1 {right:g},{top + radius:g} '
        f'V{bottom - radius:g} A{radius:g},{radius:g} 0 0 1 {right - radius:g},{bottom:g} H{stroke:g}" '
        f'fill="none" stroke-width="{stroke:g}" stroke-linecap="butt"/>'
    )
    return stem, bowl


# the standalone mark: 196 x 232, stroke 48
MARK_W, MARK_H, MARK_S, MARK_R = 196, 232, 48, 64


def mark_template(stroke: float = MARK_S, radius: float = MARK_R) -> str:
    """The mark with @stem@ / @bowl@ placeholders: painted for SVG files, turned into JSX for the web."""
    stem, bowl = d_shape(MARK_H, MARK_W, stroke, radius)
    return f'<g fill="@stem@">{stem}</g>\n    <g stroke="@bowl@">{bowl}</g>'


def paint(template: str, **colors: str) -> str:
    for name, value in colors.items():
        template = template.replace(f"@{name}@", value)
    return template


def mark_group(
    tone: str | None, *, mono: bool = False, stroke: float = MARK_S, radius: float = MARK_R
) -> str:
    template = mark_template(stroke, radius)
    if mono:
        return paint(template, stem="currentColor", bowl="currentColor")
    t = TONES[tone]  # type: ignore[index]
    return paint(template, stem=t["stem"], bowl=t["bowl"])


# ── the wordmark: DEPLOYER, 100 high, flat terminals ────────────────────────
CAP, S, GAP, RC = 100, 17, 11, 15  # cap height, stroke, space between letters, corner radius (centreline)
H2 = S / 2
W = 56  # letter width


def glyph_e(c: str) -> str:
    return (f'<path d="M{H2},0 V{CAP} M{H2},{H2} H{W} M{H2},{CAP / 2} H{W - 6} M{H2},{CAP - H2} H{W}"/>', W)  # type: ignore[return-value]


def letters(word: str, stem_c: str, bowl_c: str) -> tuple[str, float]:
    """The word as markup (origin top-left) and its width. `word` is the ink colour for every letter but D."""
    out: list[str] = []
    x = 0.0

    def add(markup: str, width: float) -> None:
        nonlocal x
        out.append(f'<g transform="translate({x:g} 0)">{markup}</g>')
        x += width + GAP

    stroke_open = f'fill="none" stroke="{word}" stroke-width="{S}" stroke-linejoin="miter" stroke-linecap="butt"'
    # D: two-tone
    stem, bowl = d_shape(CAP, W, S, RC)
    add(f'<g fill="{stem_c}">{stem}</g><g stroke="{bowl_c}">{bowl}</g>', W)
    # E
    add(
        f'<g {stroke_open}><path d="M{H2},0 V{CAP} M{H2},{H2} H{W} M{H2},{CAP / 2} H{W - 6} M{H2},{CAP - H2} H{W}"/></g>',
        W,
    )
    # P
    bowl_bottom = 55
    p_path = (
        f"M{H2},0 V{CAP} M{H2},{H2} H{W - H2 - RC} A{RC},{RC} 0 0 1 {W - H2},{H2 + RC} "
        f"V{bowl_bottom - RC} A{RC},{RC} 0 0 1 {W - H2 - RC},{bowl_bottom} H{H2}"
    )
    add(f'<g {stroke_open}><path d="{p_path}"/></g>', W)
    # L
    add(f'<g {stroke_open}><path d="M{H2},0 V{CAP} M{H2},{CAP - H2} H{W - 2}"/></g>', W - 2)
    # O
    o_path = (
        f"M{H2 + RC},{H2} H{W - H2 - RC} A{RC},{RC} 0 0 1 {W - H2},{H2 + RC} V{CAP - H2 - RC} "
        f"A{RC},{RC} 0 0 1 {W - H2 - RC},{CAP - H2} H{H2 + RC} A{RC},{RC} 0 0 1 {H2},{CAP - H2 - RC} "
        f"V{H2 + RC} A{RC},{RC} 0 0 1 {H2 + RC},{H2} Z"
    )
    add(f'<g {stroke_open}><path d="{o_path}"/></g>', W)
    # Y (filled: flat cuts at top and bottom)
    a, mid = S + 3, W / 2
    y_pts = (
        f"0,0 {a},0 {mid},{CAP * 0.18:g} {W - a},0 {W},0 {mid + S / 2},{CAP * 0.52:g} "
        f"{mid + S / 2},{CAP} {mid - S / 2},{CAP} {mid - S / 2},{CAP * 0.52:g}"
    )
    add(f'<polygon fill="{word}" points="{y_pts}"/>', W)
    # E
    add(
        f'<g {stroke_open}><path d="M{H2},0 V{CAP} M{H2},{H2} H{W} M{H2},{CAP / 2} H{W - 6} M{H2},{CAP - H2} H{W}"/></g>',
        W,
    )
    # R: P plus a leg with a flat foot
    leg = f"{W * 0.40:g},{bowl_bottom - 4} {W * 0.40 + S + 3:g},{bowl_bottom - 4} {W},{CAP} {W - S - 3:g},{CAP}"
    add(f'<g {stroke_open}><path d="{p_path}"/></g><polygon fill="{word}" points="{leg}"/>', W)
    return "\n    ".join(out), x - GAP


# ── file builders ───────────────────────────────────────────────────────────
def svg(w: float, h: float, body: str, title: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" width="{w:g}" height="{h:g}" role="img">\n'
        f"  <title>{title}</title>\n  {body}\n</svg>\n"
    )


def mark_svg(tone: str | None, *, mono: bool = False) -> str:
    return svg(MARK_W, MARK_H, mark_group(tone, mono=mono), "Deployer")


def logo_svg(tone: str | None, *, mono: bool = False) -> str:
    template, width = letters("@word@", "@stem@", "@bowl@")
    if mono:
        body = paint(template, word="currentColor", stem="currentColor", bowl="currentColor")
    else:
        t = TONES[tone]  # type: ignore[index]
        body = paint(template, word=t["word"], stem=t["stem"], bowl=t["bowl"])
    return svg(width, CAP, body, "Deployer")


def tile(
    size: int,
    *,
    radius: float,
    mark_height: float,
    bleed: bool = False,
    stroke: float = MARK_S,
    mark_radius: float = MARK_R,
) -> str:
    k = mark_height / MARK_H
    w = MARK_W * k
    x, y = (size - w) / 2, (size - mark_height) / 2
    rect = (
        f'<rect width="{size}" height="{size}" fill="{INK}"/>'
        if bleed
        else f'<rect width="{size}" height="{size}" rx="{radius:g}" fill="{INK}"/>'
    )
    body = f'{rect}\n  <g transform="translate({x:.3f} {y:.3f}) scale({k:.6f})">\n    {mark_group("ink", stroke=stroke, radius=mark_radius)}\n  </g>'
    return svg(size, size, body, "Deployer")


def to_jsx(template: str) -> str:
    """SVG markup with @colour@ placeholders to JSX that reads colours from `c`."""
    jsx = template
    jsx = jsx.replace("stroke-width", "strokeWidth").replace("stroke-linejoin", "strokeLinejoin")
    jsx = jsx.replace("stroke-linecap", "strokeLinecap")
    import re

    jsx = re.sub(r'(fill|stroke)="@(\w+)@"', lambda m: f"style={{{{ {m.group(1)}: c.{m.group(2)} }}}}", jsx)
    lines = [line.strip() for line in jsx.split("\n") if line.strip()]
    return "\n".join(" " * 12 + line if i else line for i, line in enumerate(lines))


def react_component() -> str:
    word_template, word_w = letters("@word@", "@stem@", "@bowl@")
    return f"""// GENERATED by brand/build.py from the same geometry as the SVG files in brand/. Do not edit by hand:
// change brand/build.py and run `python3 brand/build.py`.
import {{ cn }} from '../lib/cn'

/**
 * `auto` follows the page theme: Ink/near-white stem and word, and the "live" teal bowl (`--live`).
 * `on-ink` is fixed to Paper + the dark-theme teal, for surfaces that are Ink in both themes (the rail).
 */
export type LogoTone = 'auto' | 'on-ink'

const COLORS = {{
    auto: {{ stem: 'var(--foreground)', bowl: 'var(--live)', word: 'var(--foreground)' }},
    'on-ink': {{ stem: '#F7F8F5', bowl: '#4FA596', word: '#F7F8F5' }},
}} as const

interface BrandProps {{
    tone?: LogoTone
    className?: string
    /** The accessible name. Pass `null` when the word "Deployer" is already next to it. */
    title?: string | null
}}

function labelProps(title: string | null) {{
    return title === null
        ? ({{ 'aria-hidden': true as const }})
        : ({{ role: 'img' as const, 'aria-label': title }})
}}

/** The D alone: the app icon's letter. Size it with a height class (`h-6`); the width follows. */
export function Mark({{ tone = 'auto', className, title = 'Deployer' }}: BrandProps) {{
    const c = COLORS[tone]
    return (
        <svg
            viewBox="0 0 {MARK_W} {MARK_H}"
            className={{cn('block h-6 w-auto shrink-0', className)}}
            {{...labelProps(title)}}
        >
            {to_jsx(mark_template())}
        </svg>
    )
}}

/** DEPLOYER in drawn signage capitals, with the two-tone D. Size it with a height class. */
export function Logo({{ tone = 'auto', className, title = 'Deployer' }}: BrandProps) {{
    const c = COLORS[tone]
    return (
        <svg
            viewBox="0 0 {word_w:g} {CAP}"
            className={{cn('block h-6 w-auto shrink-0', className)}}
            {{...labelProps(title)}}
        >
            {to_jsx(word_template)}
        </svg>
    )
}}
"""


def write(name: str, content: str) -> Path:
    path = HERE / name
    path.write_text(content, encoding="utf-8")
    return path


def raster(svg_path: Path, out: Path, px: int) -> None:
    subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), "-o", str(out), str(svg_path)], check=True)


def raster_wide(svg_path: Path, out: Path, width: int, background: str) -> None:
    subprocess.run(["rsvg-convert", "-w", str(width), "-b", background, "-o", str(out), str(svg_path)], check=True)


def main() -> None:
    write("mark.svg", mark_svg("paper"))
    write("mark-on-ink.svg", mark_svg("ink"))
    write("mark-mono.svg", mark_svg(None, mono=True))
    write("logo.svg", logo_svg("paper"))
    write("logo-on-ink.svg", logo_svg("ink"))
    write("logo-mono.svg", logo_svg(None, mono=True))
    icon = write("icon.svg", tile(512, radius=112, mark_height=270))
    # Maskable: the platform crops to a circle or squircle, so the D stays inside the safe zone.
    maskable = write("icon-maskable.svg", tile(512, radius=0, mark_height=240, bleed=True))
    # Apple rounds the corners itself and shows the icon large: fill more of it.
    apple = write("apple-touch-icon.svg", tile(180, radius=0, mark_height=104, bleed=True))
    # Favicon: heavier strokes and a bigger D, because at 16px a stem is two pixels wide.
    favicon = write("favicon.svg", tile(64, radius=14, mark_height=44, stroke=60, mark_radius=52))

    # the same geometry as a component for the dashboard design system (source-exported, no build step)
    component = HERE.parent / "packages" / "ui" / "src" / "dashboard" / "misc" / "logo.tsx"
    component.write_text(react_component(), encoding="utf-8")

    out = HERE / "exports"
    out.mkdir(exist_ok=True)
    raster(icon, out / "icon-192x192.png", 192)
    raster(icon, out / "icon-512x512.png", 512)
    raster(maskable, out / "icon-maskable-192x192.png", 192)
    raster(maskable, out / "icon-maskable-512x512.png", 512)
    raster(apple, out / "apple-touch-icon.png", 180)
    for px in (16, 32, 48):
        raster(favicon, out / f"favicon-{px}.png", px)
    subprocess.run(
        ["convert", *(str(out / f"favicon-{px}.png") for px in (16, 32, 48)), str(out / "favicon.ico")], check=True
    )
    raster_wide(HERE / "logo.svg", out / "logo-on-paper.png", 1320, PAPER)
    raster_wide(HERE / "logo-on-ink.svg", out / "logo-on-ink.png", 1320, INK)
    print("brand written to", HERE)


if __name__ == "__main__":
    main()
