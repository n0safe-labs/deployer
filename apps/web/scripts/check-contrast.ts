/**
 * Contrast gate for the Bench Instrument token layer.
 *
 *   bun run contrast:check      # or: bun scripts/check-contrast.ts
 *
 * Reads the overrides in `src/app/theme.css` (never the vendor file), resolves
 * `var()` aliases, converts OKLCH -> linear sRGB -> WCAG 2.x luminance, and
 * asserts the floors the theme promises:
 *
 *   - text            >= 4.5 against every surface it can land on
 *   - non-text        >= 3    (borders, ring, rules, chart series on the page)
 *   - chart series    >= 1.3  apart, pairwise, in both themes
 *   - status-idle     >= 1.3  away from --muted-foreground (D11)
 *
 * Exit code 1 with the failing pair, its theme and its measured ratio.
 * Self-contained: no dependency, no DOM, no browser.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'

type Rgb = [number, number, number]
type ThemeName = 'light' | 'dark'
type Tokens = Record<string, string>

const THEMES: ThemeName[] = ['light', 'dark']

/** `oklch(L[%] C H)` -> gamut-clipped LINEAR sRGB (what luminance needs). */
function oklchToLinear(input: string): Rgb {
    const m = /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/.exec(input)
    if (!m) throw new Error(`not an oklch colour: ${input}`)
    const L = Number(m[1]) / (m[2] ? 100 : 1)
    const C = Number(m[3])
    const h = (Number(m[4]) * Math.PI) / 180
    const a = C * Math.cos(h)
    const b = C * Math.sin(h)
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
    const linear: Rgb = [
        4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
    ]
    return linear.map((v) => Math.min(1, Math.max(0, v))) as Rgb
}

const luminance = (c: Rgb): number =>
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

function contrastRatio(a: Rgb, b: Rgb): number {
    const la = luminance(a)
    const lb = luminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** Pull `--name: value;` out of the `:root` and `.dark` blocks only. */
function readBlocks(css: string, source: string): Record<ThemeName, Tokens> {
    const block = (selector: RegExp, label: string): Tokens => {
        const match = selector.exec(css)
        if (!match) throw new Error(`${source} is missing its ${label} block`)
        const tokens: Tokens = {}
        for (const decl of match[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
            // Stored without the `--` so checks read as `['foreground','card']`.
            tokens[decl[1]!.slice(2)] = decl[2]!.trim()
        return tokens
    }
    return {
        light: block(/(?:^|\n):root\s*\{([\s\S]*?)\n\}/, ':root'),
        dark: block(/(?:^|\n)\.dark\s*\{([\s\S]*?)\n\}/, '.dark'),
    }
}

/** Follow `var(--x)` chains within a theme block. */
function makeResolver(tokens: Tokens, theme: ThemeName) {
    const cache = new Map<string, Rgb>()
    const resolve = (name: string, seen: string[] = []): Rgb => {
        const cached = cache.get(name)
        if (cached) return cached
        if (seen.includes(name))
            throw new Error(
                `var() cycle in ${theme}: ${[...seen, name].join(' -> ')}`
            )
        const raw = tokens[name]
        if (!raw)
            throw new Error(`--${name} is not declared in the ${theme} block`)
        const alias = /^var\(\s*--([\w-]+)\s*\)$/.exec(raw)
        const rgb = alias
            ? resolve(alias[1]!, [...seen, name])
            : oklchToLinear(raw)
        cache.set(name, rgb)
        return rgb
    }
    return resolve
}

interface Check {
    label: string
    fg: string
    bg: string
    min: number
}

const TEXT = 4.5
const NON_TEXT = 3
const SERIES = 1.3

const STATUSES = ['live', 'pending', 'danger', 'busy', 'idle'] as const
const CHART = ['chart-1', 'chart-2', 'chart-3', 'chart-4'] as const

const TEXT_CHECKS: Check[] = [
    { label: 'foreground / background', fg: 'foreground', bg: 'background' },
    { label: 'foreground / card', fg: 'foreground', bg: 'card' },
    { label: 'card-foreground / card', fg: 'card-foreground', bg: 'card' },
    {
        label: 'popover-foreground / popover',
        fg: 'popover-foreground',
        bg: 'popover',
    },
    {
        label: 'muted-foreground / background',
        fg: 'muted-foreground',
        bg: 'background',
    },
    { label: 'muted-foreground / card', fg: 'muted-foreground', bg: 'card' },
    { label: 'muted-foreground / muted', fg: 'muted-foreground', bg: 'muted' },
    {
        label: 'secondary-foreground / secondary',
        fg: 'secondary-foreground',
        bg: 'secondary',
    },
    {
        label: 'sidebar-foreground / sidebar',
        fg: 'sidebar-foreground',
        bg: 'sidebar',
    },
    // Accent is a fill; only --accent-text may carry type, on its worst surface.
    { label: 'accent-text / background', fg: 'accent-text', bg: 'background' },
    { label: 'accent-text / card', fg: 'accent-text', bg: 'card' },
    { label: 'accent-text / muted', fg: 'accent-text', bg: 'muted' },
    // Every status word is text on any of the three chassis surfaces.
    ...STATUSES.flatMap((s): Check[] =>
        ['background', 'card', 'muted'].map((bg) => ({
            label: `status-${s} / ${bg}`,
            fg: `status-${s}`,
            bg,
        }))
    ),
].map((c) => ({ ...c, min: TEXT }))

const NON_TEXT_CHECKS: Check[] = [
    { label: 'border / background', fg: 'border', bg: 'background' },
    { label: 'border / card', fg: 'border', bg: 'card' },
    {
        label: 'control-border / background',
        fg: 'control-border',
        bg: 'background',
    },
    { label: 'control-border / card', fg: 'control-border', bg: 'card' },
    { label: 'ring / background', fg: 'ring', bg: 'background' },
    { label: 'ring / card', fg: 'ring', bg: 'card' },
    { label: 'sidebar-border / sidebar', fg: 'sidebar-border', bg: 'sidebar' },
    ...CHART.flatMap((c): Check[] =>
        ['background', 'card'].map((bg) => ({
            label: `${c} / ${bg}`,
            fg: c,
            bg,
        }))
    ),
].map((c) => ({ ...c, min: NON_TEXT }))

const SERIES_CHECKS: Check[] = CHART.flatMap((a, i) =>
    CHART.slice(i + 1).map((b) => ({
        label: `${a} vs ${b}`,
        fg: a,
        bg: b,
        min: SERIES,
    }))
)

const IDLE_SEPARATION: Check = {
    label: 'status-idle vs muted-foreground',
    fg: 'status-idle',
    bg: 'muted-foreground',
    min: SERIES,
}

// The console is one dark box in both themes, declared once in `:root`.
const CONSOLE_TEXT = [
    'console-fg',
    'console-dim',
    'console-accent',
    'console-level-error',
    'console-level-warn',
    'console-level-info',
    'console-level-debug',
] as const

const CONSOLE_CHECKS: Check[] = [
    ...CONSOLE_TEXT.map((fg) => ({
        label: `${fg} / console-bg`,
        fg,
        bg: 'console-bg',
    })),
    {
        label: 'console-rule / console-bg',
        fg: 'console-rule',
        bg: 'console-bg',
    },
    {
        label: 'console-match-current vs console-match',
        fg: 'console-match-current',
        bg: 'console-match',
    },
].map((c) => ({
    ...c,
    min: c.label.startsWith('console-rule')
        ? NON_TEXT
        : c.label.startsWith('console-match')
          ? SERIES
          : TEXT,
}))

interface Failure {
    theme: string
    label: string
    ratio: number
    min: number
}

function run(blocks: Record<ThemeName, Tokens>): Failure[] {
    const failures: Failure[] = []

    const check = (
        theme: string,
        resolveAlias: (name: string) => Rgb,
        c: Check
    ): void => {
        const ratio = contrastRatio(resolveAlias(c.fg), resolveAlias(c.bg))
        const ok = ratio >= c.min
        console.log(
            `${ok ? 'ok  ' : 'FAIL'} ${theme.padEnd(5)} ${ratio.toFixed(2).padStart(6)} >=${c.min.toFixed(1)}  ${c.label}`
        )
        if (!ok) failures.push({ theme, label: c.label, ratio, min: c.min })
    }

    for (const theme of THEMES) {
        const tokens = blocks[theme]
        const resolveAlias = makeResolver(tokens, theme)
        for (const c of [...TEXT_CHECKS, ...NON_TEXT_CHECKS, ...SERIES_CHECKS])
            check(theme, resolveAlias, c)
        check(theme, resolveAlias, IDLE_SEPARATION)

        // --input must be the retired alias: the control edge is --control-border.
        if (
            contrastRatio(
                resolveAlias('input'),
                resolveAlias('control-border')
            ) !== 1
        ) {
            failures.push({
                theme,
                label: '--input is not --control-border (border-input would be non-compliant)',
                ratio: 0,
                min: 1,
            })
        }
    }

    const consoleResolve = makeResolver(blocks.light, 'light')
    for (const c of CONSOLE_CHECKS) check('console', consoleResolve, c)

    return failures
}

const here = dirname(fileURLToPath(import.meta.url))
const themePath = resolvePath(here, '../src/app/theme.css')
const basePath = resolvePath(
    here,
    '../node_modules/@n0safe-labs/ui/src/styles/globals.css'
)

/**
 * The real cascade: the installed UI stylesheet supplies every token, and
 * theme.css overrides the ones the Bench Instrument layer owns. Reading the base
 * means an upstream change that we did not override is still measured.
 */
const base = readBlocks(readFileSync(basePath, 'utf8'), basePath)
const layer = readBlocks(readFileSync(themePath, 'utf8'), themePath)
const merged: Record<ThemeName, Tokens> = {
    light: { ...base.light, ...layer.light },
    dark: { ...base.dark, ...layer.dark },
}

const failures = run(merged)

if (failures.length > 0) {
    console.error(
        `\ncontrast:check — ${failures.length} failure(s) in ${themePath}`
    )
    for (const f of failures)
        console.error(
            `  ${f.theme.padEnd(5)} ${f.label}: ${f.ratio.toFixed(2)} < ${f.min.toFixed(1)}`
        )
    process.exit(1)
}

console.log(`\ncontrast:check — all floors met (${themePath})`)

export {}
