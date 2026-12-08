#!/usr/bin/env bun
/**
 * OPS-024 — the quality ratchet.
 *
 * `bun check --no-script` is red today in packages this batch does not own, and
 * burning that debt down package by package is the XL item. Deleting the gate
 * until it is green is how it got here. This script keeps the gate EXACT:
 *
 *   - ONE `turbo run lint type-check` for the whole repo (--continue);
 *   - every task that fails is compared with `.quality-baseline.json`;
 *   - a failure NOT in the baseline fails CI (a new error cannot land);
 *   - a baseline entry that is now green is reported so it can be removed
 *     (the ratchet only turns one way, but shrinking is a visible follow-up).
 *
 * The baseline is a list of `<package>#<task>` ids because that is what Turbo
 * reports; a package that is red in `lint` and green in `type-check` is
 * expressible, which a package-level allowlist would blur.
 *
 * Regenerate with `bun scripts/check-quality-ratchet.ts --write` after fixing a
 * package, and commit the smaller baseline with the fix.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const BASELINE_PATH = join(ROOT, '.quality-baseline.json')
const WRITE = process.argv.includes('--write')

type Line = { source?: string; level?: string; text?: string }

/** The task ids Turbo reported as failed. `--continue` makes this the complete set. */
function failedTasks(output: string, exitCode: number): Set<string> {
    const failed = new Set<string>()
    let sawFailureSummary = false
    for (const raw of output.split('\n')) {
        const line = raw.trim()
        if (line === '') continue
        let parsed: Line
        try {
            parsed = JSON.parse(line) as Line
        } catch {
            continue
        }
        const text = parsed.text ?? ''
        const match = /Failed:\s*(.+)/.exec(text)
        if (match === null) continue
        sawFailureSummary = true
        for (const token of match[1].split(/[\s,]+/)) {
            if (token.includes('#')) failed.add(token)
        }
    }
    if (exitCode !== 0 && !sawFailureSummary) {
        // A crash before the summary: an empty set would read as "all green"
        // and `--write` would persist a baseline that accepts everything.
        throw new Error(
            'turbo failed without a task summary; re-run `bun x turbo run lint type-check --continue` by hand.\n' +
                output.slice(-1500)
        )
    }
    return failed
}

function readBaseline(): Set<string> {
    if (!existsSync(BASELINE_PATH)) return new Set()
    const parsed = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as {
        tasks?: string[]
    }
    return new Set(parsed.tasks ?? [])
}

const result = Bun.spawnSync({
    cmd: [
        'bun',
        'x',
        'turbo',
        'run',
        'lint',
        'type-check',
        '--continue',
        // Force fresh outputs: a restored or partially-written dist can make a
        // lint fail against a package the gate itself just rebuilt.
        '--force',
        '--json',
    ],
    cwd: ROOT,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, FORCE_COLOR: '0' },
})
const output = `${result.stdout.toString()}\n${result.stderr.toString()}`

const current = failedTasks(output, result.exitCode ?? 0)

if (WRITE) {
    const tasks = [...current].sort()
    writeFileSync(
        BASELINE_PATH,
        `${JSON.stringify(
            {
                $comment:
                    'OPS-024 ratchet: tasks that were already red when the gate was added. Regenerate with `bun scripts/check-quality-ratchet.ts --write` ONLY after shrinking it.',
                tasks,
            },
            null,
            4
        )}\n`
    )
    console.log(
        `Wrote ${BASELINE_PATH} with ${String(tasks.length)} known-red task(s)`
    )
    process.exit(0)
}

const baseline = readBaseline()
const newFailures = [...current].filter((task) => !baseline.has(task)).sort()
const fixed = [...baseline].filter((task) => !current.has(task)).sort()

if (fixed.length > 0) {
    console.log(
        `Ratchet can shrink — now green: ${fixed.join(', ')}\n` +
            'Remove them from .quality-baseline.json with `bun scripts/check-quality-ratchet.ts --write` in the change that fixed them.'
    )
}

if (newFailures.length > 0) {
    console.error(
        `\nNew lint/type-check failure(s) outside the OPS-024 baseline:\n  ${newFailures.join('\n  ')}\n\n` +
            'Fix them, or — only for pre-existing debt being carried in this batch — add them to .quality-baseline.json with --write and say so in the change.'
    )
    process.exit(1)
}

console.log(
    `Quality ratchet OK — ${String(current.size)} known-red task(s), no new failures`
)
