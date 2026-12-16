#!/usr/bin/env bun
/**
 * Fail on new client-side polling in `apps/dashboard/src`.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * Realtime data is an oRPC stream (SSE) consumed through `ObservableLinkPlugin`
 * (`docs/architecture/transport-standard.md`). A `refetchInterval` on a screen
 * that already has a stream re-reads the same data in every open tab, ignores
 * backpressure, and leaves a timer running for data the server already pushes.
 * `setInterval` is the same mistake one level lower.
 *
 * The approved dashboard intervals are the live clock (`src/lib/use-now.ts`),
 * which reads `Date.now()` for display, the stream liveness watchdog in
 * `src/domains/service-config/hooks/observability-hooks.ts`, which resets a
 * quiet SSE connection and never reads platform data, and the dev-session
 * keepalive heartbeat in
 * `src/app/(app)/services/[serviceId]/_components/dev-session-panel.tsx`,
 * which re-sends a one-time session token while the session is live and stops
 * on unmount, stop, session change, or reveal dismissal.
 *
 * ── THE LEGACY LIST IS A RATCHET ────────────────────────────────────────────
 * The files below are the polling debt that existed when the rule was written,
 * plus bounded settles that stop as soon as their resource settles (they return
 * `false` from `refetchInterval`). Each number is the count of sites. Replace a
 * poll with its stream, lower the number, and delete the entry at zero. Never
 * add an unbounded poll; a bounded settle may be recorded with its reason.
 *
 * Test files (`*.spec.*`, `*.test.*`, `__tests__/`, `__fixtures__/`) are skipped:
 * they may drive fake timers and are not shipped.
 *
 * Usage: `bun --bun scripts/check-dashboard-polling.ts`
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DASHBOARD = 'apps/dashboard'
const SKIP = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage'])
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const TEST_FILE =
    /(?:^|\/)(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[^./]+$/

export type PollingToken = 'refetchInterval' | 'setInterval'
export type PollingViolationKind = 'new' | 'over-budget' | 'stale'

export interface PollingSource {
    /** Path relative to `apps/dashboard` (`src/...`). */
    readonly file: string
    readonly content: string
}

export interface PollingBaseline {
    readonly refetchInterval: Readonly<Record<string, number>>
    readonly setInterval: Readonly<Record<string, number>>
}

export interface PollingViolation {
    readonly file: string
    readonly line: number
    readonly token: PollingToken
    readonly kind: PollingViolationKind
    readonly message: string
}

/**
 * TODO(transport-standard): legacy client polling, counted per file.
 *
 * Every entry is debt, not permission. The matching stream replaces the poll;
 * lower the count in the same change and delete the entry when it reaches zero.
 */
export const LEGACY_REFETCH_INTERVAL_SITES = {
    'src/domains/access/hooks.ts': 1,
    // Bounded settle fallbacks while a deployment or release set is in flight.
    // The release log stream is the primary transport for the deployment; these
    // stop as soon as the row settles and never poll a durable screen.
    'src/domains/releases/hooks.ts': 1,
    'src/domains/releases/hooks/release-set-hooks.ts': 1,
} as const satisfies Readonly<Record<string, number>>

/**
 * Timers that are not data polling: the display clock, the stream liveness
 * watchdog that resets a quiet SSE connection, and the dev-session keepalive
 * heartbeat.
 */
export const APPROVED_SET_INTERVAL_SITES = {
    'src/lib/state/use-now.ts': 1,
    // The stream liveness watchdog: it resets a quiet SSE connection.
    'src/domains/service-config/hooks/observability-hooks.ts': 1,
    // Dev-session keepalive heartbeat, not data polling: sends a mutation with
    // the one-time session token while the session is live; stops on unmount,
    // stop, session change, or reveal dismissal.
    'src/app/(app)/services/[serviceId]/_components/dev-session-panel.tsx': 1,
} as const satisfies Readonly<Record<string, number>>

const TOKENS: readonly PollingToken[] = ['refetchInterval', 'setInterval']

const DEFAULT_BASELINE: PollingBaseline = {
    refetchInterval: LEGACY_REFETCH_INTERVAL_SITES,
    setInterval: APPROVED_SET_INTERVAL_SITES,
}

function normalizePath(file: string): string {
    return file.replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * Comments blanked out, offsets and newlines preserved.
 *
 * The README and the `live-orpc` documentation name the token to explain why it
 * is banned; counting documentation as a live poll makes the guard report its
 * own rule. Strings are kept because an option key can only be read in code.
 */
function blankComments(source: string): string {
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
        if (char === '/' && next === '/') {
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

function lineOf(source: string, index: number): number {
    let line = 1
    for (let cursor = 0; cursor < index; cursor += 1) {
        if (source[cursor] === '\n') line += 1
    }
    return line
}

/**
 * The matching lines for one token. `\b` keeps `refetchIntervalInBackground`
 * out: it only modifies a poll, it does not start one.
 */
function tokenLines(source: string, token: PollingToken): readonly number[] {
    const pattern =
        token === 'refetchInterval'
            ? /\brefetchInterval\b/g
            : /\bsetInterval\b/g
    const lines: number[] = []
    for (const match of source.matchAll(pattern)) {
        lines.push(lineOf(source, match.index ?? 0))
    }
    return lines
}

function violationMessage(
    token: PollingToken,
    kind: PollingViolationKind,
    allowed: number,
    actual: number
): string {
    if (kind === 'stale') {
        return `${token}: budget is ${String(allowed)} but the file has ${String(actual)}; lower it to ${String(actual)} (delete the entry at 0)`
    }
    if (kind === 'over-budget') {
        return `${token}: legacy file budget is ${String(allowed)} but the file has ${String(actual)}; replace a poll with its stream instead of adding one`
    }
    if (token === 'refetchInterval') {
        return 'new refetchInterval: realtime data belongs in an oRPC stream (docs/architecture/transport-standard.md)'
    }
    return 'new setInterval: use Effect Schedule/Stream for server work, or useNow for a display clock (docs/architecture/transport-standard.md)'
}

/**
 * Violations in the supplied sources. Pure: the tests call this with fixtures,
 * the CLI calls it with the real dashboard tree.
 */
export function findPollingViolations(
    sources: readonly PollingSource[],
    baseline: PollingBaseline = DEFAULT_BASELINE
): readonly PollingViolation[] {
    const counts = new Map<string, Map<PollingToken, readonly number[]>>()

    for (const source of sources) {
        const file = normalizePath(source.file)
        if (TEST_FILE.test(file)) continue
        const seen = new Map<PollingToken, readonly number[]>()
        for (const token of TOKENS) {
            const lines = tokenLines(blankComments(source.content), token)
            if (lines.length > 0) seen.set(token, lines)
        }
        if (seen.size > 0) counts.set(file, seen)
    }

    const violations: PollingViolation[] = []

    for (const token of TOKENS) {
        const budget = baseline[token]
        for (const [file, seen] of counts) {
            const lines = seen.get(token) ?? []
            const allowed = budget[file] ?? 0
            for (const line of lines.slice(allowed)) {
                violations.push({
                    file,
                    line,
                    token,
                    kind: allowed === 0 ? 'new' : 'over-budget',
                    message: violationMessage(
                        token,
                        allowed === 0 ? 'new' : 'over-budget',
                        allowed,
                        lines.length
                    ),
                })
            }
        }
        for (const [file, allowed] of Object.entries(budget)) {
            const actual = counts.get(file)?.get(token)?.length ?? 0
            if (actual < allowed) {
                violations.push({
                    file,
                    line: 1,
                    token,
                    kind: 'stale',
                    message: violationMessage(token, 'stale', allowed, actual),
                })
            }
        }
    }

    return violations
}

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else out.push(path)
    }
    return out
}

/** Every source file under `apps/dashboard/src`, with a deterministic order. */
export function readDashboardSources(
    root: string = ROOT
): readonly PollingSource[] {
    const base = join(root, DASHBOARD)
    return walk(join(base, 'src'))
        .filter((path) => SOURCE_FILE.test(path))
        .sort()
        .map((path) => ({
            file: relative(base, path).split(sep).join('/'),
            content: readFileSync(path, 'utf8'),
        }))
}

function main(): number {
    const violations = findPollingViolations(readDashboardSources())

    if (violations.length > 0) {
        console.error(
            `FAIL: ${String(violations.length)} dashboard polling violation(s):\n`
        )
        for (const violation of violations) {
            console.error(
                `  ${violation.file}:${String(violation.line)}  ${violation.message}`
            )
        }
        console.error(
            '\nThe standard is docs/architecture/transport-standard.md. The legacy list is a ratchet:'
        )
        console.error(
            'replace a poll with its stream and lower the count; never add a file or a site.'
        )
        return 1
    }

    const legacySites = Object.values(LEGACY_REFETCH_INTERVAL_SITES).reduce(
        (total, sites) => total + sites,
        0
    )
    const legacyFiles = Object.keys(LEGACY_REFETCH_INTERVAL_SITES).length
    const clocks = Object.entries(APPROVED_SET_INTERVAL_SITES)
        .map(([file, sites]) => `${file} (${String(sites)})`)
        .join(', ')

    console.log(
        `PASS: no new dashboard polling — ${String(legacySites)} legacy refetchInterval site(s) in ${String(legacyFiles)} file(s); setInterval only in ${clocks}.`
    )
    return 0
}

if (import.meta.main) process.exit(main())
