#!/usr/bin/env bun
/**
 * Fail on new raw colour / pixel values in the dashboard's screens.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The console has one palette (`apps/dashboard/src/app/globals.css`) and one type
 * scale (`apps/dashboard/DESIGN.md`). A screen that writes `#e8590c`, `bg-red-500`
 * or `text-[13px]` invents a second value: it drifts in dark mode, breaks the
 * contrast contract, and cannot be changed everywhere at once. The tokens are the
 * design contract; this guard makes a new literal visible in review.
 *
 * ── RULES ───────────────────────────────────────────────────────────────────
 * - `hex`             `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` in `.tsx/.ts/.css`
 * - `color-function`  literal `rgb(`, `hsl(`, `oklch(`, … calls
 * - `palette`         Tailwind palette scales (`bg-red-500`, `hover:text-amber-700`)
 * - `arbitrary-px`    arbitrary pixel classes (`p-[13px]`, `text-[12px]`, `w-[232px]`)
 *
 * Inline `style={{ … #… }}` is caught by the hex/colour-function rules. Comments
 * are ignored so prose that names a colour does not trip the guard.
 *
 * ── ALLOWLIST, NOT A BLANKET IGNORE ─────────────────────────────────────────
 * The exceptions are explicit and each names its reason:
 * - token sources (`globals.css`, `tokens.*`, `globals.*`) are where literals live;
 * - tests/specs/fixtures;
 * - the OG social card and the web manifest, which must carry literal colours because
 *   Satori and the manifest format cannot read CSS variables;
 * - the dev-only devtools panel;
 * - four `viewBox` canvases where `px` classes are SVG user units, not page spacing.
 *
 * A screen is never allowlisted. `scripts/design-token-baseline.json` records the
 * remaining literal sites per file/rule/value, so a new value fails even if it
 * replaces another one.
 *
 * ── THE BASELINE IS A RATCHET ───────────────────────────────────────────────
 * Default: compare against the baseline. A new finding exits 1 and prints
 * `file:line:match`; equal or fewer exits 0 and prints the shrink. `--update`
 * rewrites the baseline — run it only after diagnosing every new line. `--report`
 * prints every finding and always exits 0 (an inventory, not a gate).
 *
 * There is no semantic check here: a status still needs a word and a glyph, and a
 * focus ring still needs to be visible. That review bar is
 * `docs/design/accessibility.md`.
 *
 * Usage: `bun scripts/check-design-tokens.ts [--update | --report]`
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DASHBOARD_SRC = 'apps/dashboard/src'
const BASELINE = 'scripts/design-token-baseline.json'
const FALLBACK_BASELINE = join(ROOT, BASELINE)

const SCAN_ROOTS = ['app', 'components', 'domains', 'lib'] as const
const SOURCE_FILE = /\.(?:tsx|ts|css)$/
const SKIP_DIRS = new Set([
    'node_modules',
    'dist',
    '.next',
    '.turbo',
    'coverage',
    'generated',
    '__generated__',
    'vendor',
])
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

export type DesignTokenRule =
    'hex' | 'color-function' | 'palette' | 'arbitrary-px'

const ALL_RULES: readonly DesignTokenRule[] = [
    'hex',
    'color-function',
    'palette',
    'arbitrary-px',
]

export interface DesignTokenSource {
    /** Repo-relative path (`apps/dashboard/src/...`). */
    readonly file: string
    readonly content: string
}

export interface DesignTokenFinding {
    readonly file: string
    readonly line: number
    readonly column: number
    readonly rule: DesignTokenRule
    readonly match: string
}

/**
 * One explicit exception. `rules` narrows it (the manifest may use hex, not px);
 * `applies` keeps the exception visible next to the reason it exists.
 */
export interface DesignTokenAllowlistEntry {
    readonly id: string
    readonly reason: string
    readonly rules: readonly DesignTokenRule[] | 'all'
    readonly applies: (file: string) => boolean
}

const hasBasename = (file: string, names: readonly string[]): boolean => {
    const name = file.slice(file.lastIndexOf('/') + 1)
    return names.some(
        (candidate) => name === candidate || name.startsWith(`${candidate}.`)
    )
}

const isOneOf = (files: readonly string[]) => (file: string) =>
    files.includes(file)

const SVG_CANVASES = [
    'apps/dashboard/src/app/(app)/fleet/mesh/_components/mesh-topology.tsx',
    'apps/dashboard/src/app/(app)/fleet/networks/_components/topology.tsx',
    'apps/dashboard/src/domains/infra/components/infra-canvas.tsx',
    'apps/dashboard/src/domains/platform-metrics/components/metric-series-chart.tsx',
] as const

export const DESIGN_TOKEN_ALLOWLIST: readonly DesignTokenAllowlistEntry[] = [
    {
        id: 'design-tokens',
        reason: 'token sources are where the literal values are declared',
        rules: 'all',
        applies: (file) => hasBasename(file, ['globals', 'tokens']),
    },
    {
        id: 'tests',
        reason: 'tests and fixtures may drive an arbitrary colour or size',
        rules: 'all',
        applies: (file) => TEST_FILE.test(file),
    },
    {
        id: 'svg-canvas',
        reason: 'px classes are SVG user units inside a viewBox scaling context, not page spacing',
        rules: ['arbitrary-px'],
        applies: isOneOf(SVG_CANVASES),
    },
    {
        id: 'og-card',
        reason: 'Satori renders the social card from literal colours; it is not a themed screen',
        rules: ['hex'],
        applies: isOneOf(['apps/dashboard/src/components/og/og-card.tsx']),
    },
    {
        id: 'web-manifest',
        reason: 'the web app manifest format cannot read CSS variables; colours must be literal',
        rules: ['hex'],
        applies: isOneOf(['apps/dashboard/src/app/manifest.ts']),
    },
    {
        id: 'devtools',
        reason: 'the dev-only devtools panel draws outside the product theme and is not shipped',
        rules: ['color-function'],
        applies: isOneOf(['apps/dashboard/src/components/devtools-custom.tsx']),
    },
]

export interface DesignTokenBaseline {
    readonly version: 1
    /** file → rule → matched text → allowed site count. */
    readonly counts: Readonly<
        Record<
            string,
            Readonly<
                Partial<
                    Record<DesignTokenRule, Readonly<Record<string, number>>>
                >
            >
        >
    >
}

export interface DesignTokenShrink {
    readonly file: string
    readonly rule: DesignTokenRule
    readonly match: string
    readonly allowed: number
    readonly actual: number
}

export interface DesignTokenDrift {
    readonly added: readonly DesignTokenFinding[]
    readonly shrunk: readonly DesignTokenShrink[]
}

const HEX_COLOUR =
    /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/gi
const TAILWIND_PALETTE =
    /(?<![\w-])((?:[a-z0-9-]+:)*(?:bg|text|border|border-[trblxy]|ring|ring-offset|divide|outline|decoration|from|via|to|fill|stroke|shadow|accent|caret)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)|white|black)(?:\/[0-9]{1,3})?)(?![\w-])/g
const ARBITRARY_PX =
    /(?<![\w-])(-?(?:[a-z0-9-]+:)*[a-z][a-z0-9-]*-\[[0-9.]+px\])(?![\w-])/g

const RULES: readonly {
    readonly rule: DesignTokenRule
    readonly pattern: RegExp
}[] = [
    { rule: 'hex', pattern: HEX_COLOUR },
    { rule: 'color-function', pattern: COLOR_FUNCTION },
    { rule: 'palette', pattern: TAILWIND_PALETTE },
    { rule: 'arbitrary-px', pattern: ARBITRARY_PX },
]

function normalizePath(file: string): string {
    return file.replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * Comments blanked out, offsets and newlines preserved. Strings and template
 * literals are kept: a colour in a class string or an inline style is live code.
 * CSS gets block comments only; `//` is not a comment there.
 */
export function blankComments(source: string, css = false): string {
    let out = ''
    let quote: string | null = null
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i] ?? ''
        const next = source[i + 1] ?? ''
        if (quote !== null) {
            out += char
            if (char === '\\') {
                out += next
                i += 1
            } else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            out += char
            continue
        }
        if (!css && char === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') {
                out += ' '
                i += 1
            }
            out += '\n'
            continue
        }
        if (char === '/' && next === '*') {
            while (
                i < source.length &&
                !(source[i] === '*' && source[i + 1] === '/')
            ) {
                out += source[i] === '\n' ? '\n' : ' '
                i += 1
            }
            out += '  '
            i += 1
            continue
        }
        out += char
    }
    return out
}

function lineStartsOf(source: string): readonly number[] {
    const starts = [0]
    for (let i = 0; i < source.length; i += 1) {
        if (source[i] === '\n') starts.push(i + 1)
    }
    return starts
}

/** 1-based line for a match offset. */
function lineAt(starts: readonly number[], index: number): number {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if ((starts[mid] ?? 0) <= index) low = mid
        else high = mid - 1
    }
    return low + 1
}

function allowed(
    finding: DesignTokenFinding,
    allowlist: readonly DesignTokenAllowlistEntry[]
): boolean {
    return allowlist.some((entry) => {
        if (!entry.applies(finding.file)) return false
        return entry.rules === 'all' || entry.rules.includes(finding.rule)
    })
}

function compareText(a: string, b: string): number {
    if (a < b) return -1
    if (a > b) return 1
    return 0
}

/**
 * Findings in the supplied sources. Pure: tests pass fixtures, the CLI passes the
 * real dashboard tree.
 */
export function findDesignTokenFindings(
    sources: readonly DesignTokenSource[],
    allowlist: readonly DesignTokenAllowlistEntry[] = DESIGN_TOKEN_ALLOWLIST
): readonly DesignTokenFinding[] {
    const findings: DesignTokenFinding[] = []
    const seen = new Set<string>()

    for (const source of sources) {
        const file = normalizePath(source.file)
        if (TEST_FILE.test(file)) continue
        const code = blankComments(source.content, file.endsWith('.css'))
        const starts = lineStartsOf(code)

        for (const { rule, pattern } of RULES) {
            pattern.lastIndex = 0
            for (const match of code.matchAll(pattern)) {
                const value = match[0]
                const index = match.index ?? 0
                const finding: DesignTokenFinding = {
                    file,
                    line: lineAt(starts, index),
                    column:
                        index - (starts[lineAt(starts, index) - 1] ?? 0) + 1,
                    rule,
                    match: value,
                }
                if (allowed(finding, allowlist)) continue
                const key = `${file}\u0000${String(finding.line)}\u0000${String(
                    finding.column
                )}\u0000${rule}\u0000${value}`
                if (seen.has(key)) continue
                seen.add(key)
                findings.push(finding)
            }
        }
    }

    return findings.sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            a.line - b.line ||
            a.column - b.column ||
            compareText(a.rule, b.rule) ||
            compareText(a.match, b.match)
    )
}

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else out.push(path)
    }
    return out
}

/** Every screen source under the four dashboard roots, deterministic order. */
export function readDashboardSources(
    root: string = ROOT
): readonly DesignTokenSource[] {
    const files: string[] = []
    for (const dir of SCAN_ROOTS) {
        const base = join(root, DASHBOARD_SRC, dir)
        if (existsSync(base)) files.push(...walk(base))
    }
    return files
        .filter((path) => SOURCE_FILE.test(path))
        .sort()
        .map((path) => ({
            file: normalizePath(relative(root, path)),
            content: readFileSync(path, 'utf8'),
        }))
}

function sortedCounts(
    counts: Record<
        string,
        Partial<Record<DesignTokenRule, Record<string, number>>>
    >
): Record<string, Partial<Record<DesignTokenRule, Record<string, number>>>> {
    const result: Record<
        string,
        Partial<Record<DesignTokenRule, Record<string, number>>>
    > = {}
    for (const file of Object.keys(counts).sort(compareText)) {
        const rules = counts[file] ?? {}
        const sortedRules: Partial<
            Record<DesignTokenRule, Record<string, number>>
        > = {}
        for (const rule of ALL_RULES) {
            const values = rules[rule]
            if (values === undefined) continue
            const sortedValues: Record<string, number> = {}
            for (const value of Object.keys(values).sort(compareText)) {
                sortedValues[value] = values[value] ?? 0
            }
            sortedRules[rule] = sortedValues
        }
        result[file] = sortedRules
    }
    return result
}

/** The baseline the current tree would produce. `--update` writes exactly this. */
export function baselineFromFindings(
    findings: readonly DesignTokenFinding[]
): DesignTokenBaseline {
    const counts: Record<
        string,
        Partial<Record<DesignTokenRule, Record<string, number>>>
    > = {}
    for (const finding of findings) {
        const rules = (counts[finding.file] ??= {})
        const values = (rules[finding.rule] ??= {})
        values[finding.match] = (values[finding.match] ?? 0) + 1
    }
    return { version: 1, counts: sortedCounts(counts) }
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** Parse and validate a baseline document. Throws on a malformed file. */
export function parseBaseline(
    text: string,
    source = BASELINE
): DesignTokenBaseline {
    const parsed: unknown = JSON.parse(text)
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        (parsed as { version?: unknown }).version !== 1
    ) {
        throw new Error(`${source}: expected a version-1 baseline`)
    }
    const raw = (parsed as { counts?: unknown }).counts
    if (typeof raw !== 'object' || raw === null) {
        throw new Error(`${source}: expected a "counts" object`)
    }
    const counts: Record<
        string,
        Partial<Record<DesignTokenRule, Record<string, number>>>
    > = {}
    for (const [file, rules] of Object.entries(
        raw as Record<string, unknown>
    )) {
        if (typeof rules !== 'object' || rules === null) {
            throw new Error(`${source}: counts for ${file} must be an object`)
        }
        const parsedRules: Partial<
            Record<DesignTokenRule, Record<string, number>>
        > = {}
        for (const [rule, values] of Object.entries(
            rules as Record<string, unknown>
        )) {
            if (!ALL_RULES.includes(rule as DesignTokenRule)) {
                throw new Error(`${source}: unknown rule ${rule} in ${file}`)
            }
            if (typeof values !== 'object' || values === null) {
                throw new Error(`${source}: ${file}/${rule} must be an object`)
            }
            const parsedValues: Record<string, number> = {}
            for (const [value, count] of Object.entries(
                values as Record<string, unknown>
            )) {
                if (!isCount(count)) {
                    throw new Error(
                        `${source}: ${file}/${rule}/${value} must be a non-negative integer`
                    )
                }
                parsedValues[value] = count
            }
            parsedRules[rule as DesignTokenRule] = parsedValues
        }
        counts[file] = parsedRules
    }
    return { version: 1, counts: sortedCounts(counts) }
}

function allowedCount(
    baseline: DesignTokenBaseline,
    finding: DesignTokenFinding
): number {
    return baseline.counts[finding.file]?.[finding.rule]?.[finding.match] ?? 0
}

/**
 * Compare the current findings with the baseline.
 *
 * Counts keyed by file/rule/value, not line: moving a line is not a design change,
 * while swapping one raw value for another is. `added` is what fails the gate;
 * `shrunk` is informational and asks the next person to lower the baseline.
 */
export function compareFindings(
    findings: readonly DesignTokenFinding[],
    baseline: DesignTokenBaseline
): DesignTokenDrift {
    const groups = new Map<
        string,
        {
            finding: DesignTokenFinding
            entries: DesignTokenFinding[]
        }
    >()

    for (const finding of findings) {
        const key = `${finding.file}\u0000${finding.rule}\u0000${finding.match}`
        const group = groups.get(key)
        if (group === undefined) {
            groups.set(key, { finding, entries: [finding] })
        } else {
            group.entries.push(finding)
        }
    }

    const added: DesignTokenFinding[] = []
    for (const { finding, entries } of groups.values()) {
        const allowance = allowedCount(baseline, finding)
        if (entries.length > allowance) {
            added.push(...entries.slice(allowance))
        }
    }

    const shrunk: DesignTokenShrink[] = []
    for (const [file, rules] of Object.entries(baseline.counts)) {
        for (const rule of ALL_RULES) {
            const values = rules[rule]
            if (values === undefined) continue
            for (const [match, allowance] of Object.entries(values)) {
                const actual =
                    groups.get(`${file}\u0000${rule}\u0000${match}`)?.entries
                        .length ?? 0
                if (actual < allowance) {
                    shrunk.push({
                        file,
                        rule,
                        match,
                        allowed: allowance,
                        actual,
                    })
                }
            }
        }
    }

    added.sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            a.line - b.line ||
            a.column - b.column ||
            compareText(a.rule, b.rule) ||
            compareText(a.match, b.match)
    )
    shrunk.sort(
        (a, b) =>
            compareText(a.file, b.file) ||
            compareText(a.rule, b.rule) ||
            compareText(a.match, b.match)
    )

    return { added, shrunk }
}

function formatFinding(finding: DesignTokenFinding): string {
    return `${finding.file}:${String(finding.line)}:${String(finding.column)}  ${finding.rule}  ${finding.match}`
}

function readBaseline(path: string): DesignTokenBaseline | undefined {
    if (!existsSync(path)) return undefined
    return parseBaseline(readFileSync(path, 'utf8'), BASELINE)
}

function main(argv: readonly string[] = process.argv.slice(2)): number {
    const update = argv.includes('--update')
    const report = argv.includes('--report')
    const unknown = argv.filter(
        (arg) => arg !== '--update' && arg !== '--report'
    )
    if (unknown.length > 0) {
        console.error(
            `Usage: bun scripts/check-design-tokens.ts [--update | --report]\nUnknown: ${unknown.join(' ')}`
        )
        return 2
    }
    if (update && report) {
        console.error('Choose one of --update or --report, not both.')
        return 2
    }

    const findings = findDesignTokenFindings(readDashboardSources())
    const baselinePath = process.env.DESIGN_TOKEN_BASELINE ?? FALLBACK_BASELINE

    if (report) {
        if (findings.length === 0) {
            console.log(
                'PASS: no raw colour or pixel values in dashboard screens.'
            )
        } else {
            console.log(`${String(findings.length)} design-token finding(s):`)
            for (const finding of findings)
                console.log(`  ${formatFinding(finding)}`)
        }
        return 0
    }

    if (update) {
        const baseline = baselineFromFindings(findings)
        writeFileSync(
            baselinePath,
            `${JSON.stringify(
                {
                    $comment:
                        'Design-token ratchet. Literal colours/px already in dashboard screens. Regenerate with `bun scripts/check-design-tokens.ts --update` ONLY after shrinking, and never to accept a new screen value.',
                    ...baseline,
                },
                null,
                4
            )}\n`
        )
        const files = Object.keys(baseline.counts).length
        console.log(
            `WROTE ${BASELINE}: ${String(findings.length)} finding(s) in ${String(files)} file(s).`
        )
        return 0
    }

    const baseline = readBaseline(baselinePath)
    if (baseline === undefined) {
        console.error(
            `FAIL: ${BASELINE} is missing. Run \`bun scripts/check-design-tokens.ts --update\` once and review every line.`
        )
        return 1
    }

    const drift = compareFindings(findings, baseline)
    if (drift.added.length > 0) {
        console.error(
            `FAIL: ${String(drift.added.length)} new design-token finding(s):\n`
        )
        for (const finding of drift.added) {
            console.error(`  ${formatFinding(finding)}`)
        }
        console.error(
            '\nThe tokens are apps/dashboard/src/app/globals.css and DESIGN.md. Use a token class or a'
        )
        console.error(
            'component from @deployer/ui/dashboard. The baseline is a ratchet: never add a value to it'
        )
        console.error('to make a screen pass; remove the literal instead.')
        return 1
    }

    const total = findings.length
    if (drift.shrunk.length > 0) {
        console.log(
            `PASS: no new design-token findings — ${String(total)} recorded, ${String(
                drift.shrunk.reduce(
                    (sum, item) => sum + (item.allowed - item.actual),
                    0
                )
            )} fewer than the baseline.`
        )
        for (const item of drift.shrunk) {
            console.log(
                `  shrank: ${item.file}  ${item.rule}  ${item.match}  ${String(item.allowed)} → ${String(item.actual)}`
            )
        }
        console.log(
            'Run `bun scripts/check-design-tokens.ts --update` to record the shrink.'
        )
    } else {
        console.log(
            `PASS: no new design-token findings — ${String(total)} recorded site(s).`
        )
    }
    return 0
}

if (import.meta.main) process.exit(main())
