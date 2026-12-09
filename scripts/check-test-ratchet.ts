#!/usr/bin/env bun
/**
 * Test ratchet — the same shape as the OPS-024 quality ratchet, for the suite.
 *
 * The Deployer product has a large WIP test backlog in two workspaces
 * (`svc-project`, `svc-node-agent`) that predates the CI test job. Deleting the
 * job until they are green is how the backlog grew; letting a red job land is
 * how everyone learns to ignore CI. This keeps the gate exact:
 *
 *   - ONE `turbo run test` over the product workspaces (--continue) with the
 *     same concurrency the root script uses;
 *   - every failing `<package>#test` task is compared with `.test-baseline.json`;
 *   - a failure NOT in the baseline fails CI (a new regression cannot land);
 *   - a baseline entry that is now green is reported so it can be removed.
 *
 * Regenerate with `bun scripts/check-test-ratchet.ts --write` ONLY after
 * shrinking the baseline.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const BASELINE_PATH = join(ROOT, '.test-baseline.json')
const WRITE = process.argv.includes('--write')

type Line = { source?: string; level?: string; text?: string }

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
        throw new Error(
            'turbo failed without a task summary; re-run `bun x turbo run test --continue` by hand.\n' +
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
        'test',
        '--filter=!@n0safe-labs/*',
        // Two at a time: the test task builds its dependencies, and three Next
        // apps plus a Vite build at four-way concurrency can exhaust the runner.
        '--concurrency=2',
        '--continue',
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
                    'Test ratchet: test tasks that were already red when the CI test job was added. Regenerate with `bun scripts/check-test-ratchet.ts --write` ONLY after shrinking it.',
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

/**
 * Re-run one failed task alone, with readable logs.
 *
 * The batch run pins concurrency 2 to keep the runner alive; a Next build next
 * to two vitest pools can still starve a small package. A serial retry tells a
 * real break apart from runner contention, and gives the log the ratchet needs
 * to explain a persistent failure. A task that only failed in the batch is
 * reported as flaky rather than silently ignored.
 */
function retryOne(task: string): { ok: boolean; output: string } {
    const result = Bun.spawnSync({
        cmd: [
            'bun',
            'x',
            'turbo',
            'run',
            'test',
            // Turbo's `--filter` matches a package, not `package#task`; a batch
            // summary names `<pkg>#test`, so retry the package's test task.
            `--filter=${task.split('#')[0]}`,
            '--concurrency=1',
            '--force',
            '--output-logs=full',
        ],
        cwd: ROOT,
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, FORCE_COLOR: '0' },
    })
    return {
        ok: (result.exitCode ?? 0) === 0,
        output: `${result.stdout.toString()}\n${result.stderr.toString()}`,
    }
}

function tail(text: string, limit: number): string {
    return text.split('\n').slice(-limit).join('\n')
}

const baseline = readBaseline()
const newFailures = [...current].filter((task) => !baseline.has(task)).sort()
const fixed = [...baseline].filter((task) => !current.has(task)).sort()

if (fixed.length > 0) {
    console.log(
        `Test ratchet can shrink — now green: ${fixed.join(', ')}\n` +
            'Remove them from .test-baseline.json with `bun scripts/check-test-ratchet.ts --write` in the change that fixed them.'
    )
}

if (newFailures.length > 0) {
    console.error(
        `\nNew test failure(s) outside the test ratchet baseline:\n  ${newFailures.join('\n  ')}\n\n` +
            'Retrying each one serially to separate a real break from runner contention.'
    )
    const flaky: string[] = []
    const persistent: string[] = []
    for (const task of newFailures) {
        const retry = retryOne(task)
        if (retry.ok) {
            flaky.push(task)
            console.error(`  ${task}: passed on serial retry`)
            continue
        }
        persistent.push(task)
        console.error(`  ${task}: still failing\n${tail(retry.output, 80)}`)
    }
    if (persistent.length > 0) {
        console.error(
            `\nTest ratchet failed: ${persistent.join(', ')}\n` +
                'Fix them, or only for pre-existing WIP being carried in this batch add them to .test-baseline.json with --write and say so in the change.'
        )
        process.exit(1)
    }
    console.log(
        `\nTest ratchet OK after serial retry — batch-only failure(s): ${flaky.join(', ')}. ` +
            'They passed alone; investigate runner contention rather than accepting a regression.'
    )
    process.exit(0)
}

console.log(
    `Test ratchet OK — ${String(current.size)} known-red task(s), no new failures`
)
