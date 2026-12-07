/**
 * C6 — `Effect.tryPromise({ ... })` must receive an `AbortSignal`.
 *
 * A promise that cannot be interrupted outlives the fiber that started it: the request
 * times out, the fiber is interrupted, and the Docker/DB/HTTP call keeps running. The
 * package already ships the fix — `fromAbortable` (`@n0safe-labs/effect-core`) — which
 * threads the fiber's signal into the callback. The block therefore has to mention
 * `signal`, `AbortSignal` or `fromAbortable`.
 *
 * Only the object form is checked: that is the shape the architecture prescribes.
 *
 * The backlog is a ratchet (`.abort-signal-baseline.json`): pre-existing blocks are
 * recorded by a hash of their body, a new block fails the gate, and a fixed block is
 * reported so the baseline can shrink. Regenerate with `--write` ONLY after shrinking.
 *
 * Usage: bun scripts/check-abort-signal.ts [--write]
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const BASELINE = join(ROOT, '.abort-signal-baseline.json')
const WRITE = process.argv.includes('--write')
const SCAN = [
    resolve(ROOT, 'apps'),
    resolve(ROOT, 'packages'),
    resolve(ROOT, 'tooling'),
]
const SKIP = new Set(['node_modules', 'dist', '.turbo', '.next', '__tests__'])
const CALL = /Effect\.tryPromise\s*\(\s*\{/g
const HAS_SIGNAL = /\b(signal|AbortSignal|fromAbortable)\b/

type Violation = { readonly file: string; readonly line: number; readonly hash: string }
type BaselineEntry = { readonly file: string; readonly hash: string; readonly line: number }

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (
            entry.name.endsWith('.ts') &&
            !entry.name.endsWith('.d.ts') &&
            !entry.name.endsWith('.spec.ts') &&
            !entry.name.endsWith('.e2e-spec.ts')
        )
            out.push(path)
    }
    return out
}

function lineOf(source: string, index: number): number {
    let line = 1
    for (let i = 0; i < index; i += 1) if (source[i] === '\n') line += 1
    return line
}

/**
 * The object literal that follows the call's `(`, braces included. String, template and
 * comment bodies are skipped so a `}` inside them cannot end the literal early.
 */
function blockAt(source: string, open: number): string {
    let depth = 0
    for (let i = open; i < source.length; i += 1) {
        const char = source[i]
        if (char === '"' || char === "'" || char === '`') {
            const quote = char
            for (i += 1; i < source.length && source[i] !== quote; i += 1) {
                if (source[i] === '\\') i += 1
            }
            continue
        }
        if (char === '/' && source[i + 1] === '/') {
            while (i < source.length && source[i] !== '\n') i += 1
            continue
        }
        if (char === '/' && source[i + 1] === '*') {
            for (
                i += 2;
                i < source.length &&
                !(source[i] === '*' && source[i + 1] === '/');
                i += 1
            );
            i += 1
            continue
        }
        if (char === '{') depth += 1
        else if (char === '}') {
            depth -= 1
            if (depth === 0) return source.slice(open, i + 1)
        }
    }
    return source.slice(open)
}

/** A stable identity across unrelated line shifts: the file plus the block's own text. */
function fingerprint(file: string, block: string): string {
    const normalized = block.replace(/\s+/g, ' ').trim()
    return `${file}:${createHash('sha256').update(normalized).digest('hex')}`
}

const violations: Violation[] = []

for (const file of SCAN.flatMap((dir) => walk(dir))) {
    const rel = relative(ROOT, file)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(CALL)) {
        const block = blockAt(source, match.index + match[0].length - 1)
        if (HAS_SIGNAL.test(block)) continue
        violations.push({
            file: rel,
            line: lineOf(source, match.index),
            hash: fingerprint(rel, block),
        })
    }
}

function readBaseline(): Set<string> {
    if (!existsSync(BASELINE)) return new Set()
    const parsed = JSON.parse(readFileSync(BASELINE, 'utf8')) as {
        entries?: BaselineEntry[]
    }
    return new Set((parsed.entries ?? []).map((entry) => `${entry.file}:${entry.hash}`))
}

if (WRITE) {
    const entries = violations
        .map((v) => ({ file: v.file, hash: v.hash.split(':').at(-1) ?? '', line: v.line }))
        .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    writeFileSync(
        BASELINE,
        `${JSON.stringify(
            {
                $comment:
                    'C6 ratchet: Effect.tryPromise blocks without an AbortSignal. Regenerate with `bun scripts/check-abort-signal.ts --write` ONLY after shrinking.',
                entries,
            },
            null,
            4
        )}\n`
    )
    console.log(`Wrote ${BASELINE} with ${entries.length} known site(s)`)
    process.exit(0)
}

const baseline = readBaseline()
const current = new Set(violations.map((v) => v.hash))
const newViolations = violations.filter((v) => !baseline.has(v.hash))
const fixed = [...baseline].filter((key) => !current.has(key))

if (fixed.length > 0) {
    console.log(
        `C6 ratchet can shrink — ${fixed.length} baseline site(s) are now covered. ` +
            'Regenerate with --write in the change that fixed them.'
    )
}

if (newViolations.length > 0) {
    console.error(
        `FAIL: ${newViolations.length} new Effect.tryPromise block(s) carry no AbortSignal:`
    )
    for (const v of newViolations) console.error(`  ${v.file}:${v.line}`)
    console.error(
        "\nUse fromAbortable(() => promise, error) from @n0safe-labs/effect-core, or pass the fiber's signal."
    )
    process.exit(1)
}

console.log(
    `C6 ratchet OK — ${violations.length} known site(s), no new un-abortable promises.`
)
