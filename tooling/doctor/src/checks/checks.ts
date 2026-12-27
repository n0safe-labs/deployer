import { spawn } from 'node:child_process'

export type CheckGroup =
    | 'nest'
    | 'contracts'
    | 'web'
    | 'docs'
    | 'quality'
    | 'infra'
    | 'tests'

export type CheckTask = {
    readonly group: CheckGroup
    readonly script: string
}

export type CheckResult = {
    readonly task: CheckTask
    readonly exitCode: number
    readonly stdout: string
    readonly stderr: string
}

export const CHECK_GROUPS: Readonly<Record<CheckGroup, readonly CheckTask[]>> = {
    nest: [
        { group: 'nest', script: 'check:di-graph' },
        { group: 'nest', script: 'check:di-imports' },
        { group: 'nest', script: 'check:global-modules' },
        { group: 'nest', script: 'check:module-claims' },
        { group: 'nest', script: 'check:effect-runtime' },
        { group: 'nest', script: 'check:doctor:type-check' },
        { group: 'nest', script: 'check:doctor:lint' },
        { group: 'nest', script: 'check:doctor:test' },
    ],
    contracts: [
        { group: 'contracts', script: 'check:package-subpath-imports' },
        { group: 'contracts', script: 'check:contract-errors' },
        { group: 'contracts', script: 'check:contract-implementations' },
        { group: 'contracts', script: 'check:repo-scope' },
        { group: 'contracts', script: 'check:service-surface-parity' },
        { group: 'contracts', script: 'check:access-requirements' },
    ],
    web: [
        { group: 'web', script: 'check:dashboard-polling' },
        { group: 'web', script: 'check:design-tokens' },
        { group: 'web', script: 'check:a11y-audit' },
    ],
    docs: [{ group: 'docs', script: 'check:docs-catalogue' }],
    quality: [
        { group: 'quality', script: 'check-env' },
        { group: 'quality', script: 'check:quality-ratchet' },
        { group: 'quality', script: 'check:abort-signal' },
    ],
    infra: [{ group: 'infra', script: 'check:swarm:cli-lock' }],
    tests: [{ group: 'tests', script: 'check:guards:test' }],
}

export const CI_CHECKS: readonly CheckTask[] = [
    ...CHECK_GROUPS.nest,
    ...CHECK_GROUPS.contracts,
    ...CHECK_GROUPS.web,
    ...CHECK_GROUPS.docs,
    ...CHECK_GROUPS.quality,
    ...CHECK_GROUPS.infra,
    ...CHECK_GROUPS.tests,
]

export const DEFAULT_CHECK_CONCURRENCY = 2

export function parseConcurrency(value: string | undefined): number {
    if (value === undefined) return DEFAULT_CHECK_CONCURRENCY
    const parsed = Number(value)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) {
        throw new Error('--concurrency must be an integer between 1 and 4')
    }
    return parsed
}

function runScript(root: string, task: CheckTask): Promise<CheckResult> {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, ['run', task.script], {
            cwd: root,
            env: process.env,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        const stdout: string[] = []
        const stderr: string[] = []
        let settled = false

        child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk.toString()))
        child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk.toString()))

        child.on('error', (error: Error) => {
            if (settled) return
            settled = true
            resolve({
                task,
                exitCode: 1,
                stdout: stdout.join(''),
                stderr: stderr.join('') + error.message + '\n',
            })
        })
        child.on('close', (code) => {
            if (settled) return
            settled = true
            resolve({
                task,
                exitCode: code ?? 1,
                stdout: stdout.join(''),
                stderr: stderr.join(''),
            })
        })
    })
}

/** Run checks with bounded concurrency, then print complete, non-interleaved task logs. */
export async function runCheckTasks(
    root: string,
    tasks: readonly CheckTask[],
    concurrency = DEFAULT_CHECK_CONCURRENCY,
    execute: (root: string, task: CheckTask) => Promise<CheckResult> = runScript
): Promise<CheckResult[]> {
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) {
        throw new Error('Check concurrency must be between 1 and 4')
    }

    const results = new Array<CheckResult>(tasks.length)
    let next = 0

    const worker = async (): Promise<void> => {
        for (;;) {
            const index = next
            next += 1
            if (index >= tasks.length) return
            const task = tasks[index]
            if (task === undefined) return
            results[index] = await execute(root, task)
        }
    }

    await Promise.all(
        Array.from(
            { length: Math.min(concurrency, tasks.length) },
            () => worker()
        )
    )

    for (const result of results) {
        if (result === undefined) continue
        process.stdout.write(
            `::group::${result.task.group} / ${result.task.script}\n`
        )
        if (result.stdout.length > 0) process.stdout.write(result.stdout)
        if (result.stderr.length > 0) process.stderr.write(result.stderr)
        if (result.exitCode === 0) {
            process.stdout.write(`PASS: ${result.task.script}\n`)
        } else {
            process.stdout.write(
                `FAIL: ${result.task.script} (exit ${String(result.exitCode)})\n`
            )
        }
        process.stdout.write('::endgroup::\n')
    }

    const failed = results.filter(
        (result) => result !== undefined && result.exitCode !== 0
    )
    process.stdout.write(
        `\nDoctor checks: ${String(results.length - failed.length)} passed, ${String(failed.length)} failed.\n`
    )
    if (failed.length > 0) {
        process.stderr.write(
            'Failed checks: ' +
                failed.map((result) => result.task.script).join(', ') +
                '\n'
        )
    }

    return results
}

export async function runCheckGroup(
    root: string,
    group: CheckGroup,
    concurrency: number
): Promise<number> {
    const results = await runCheckTasks(
        root,
        CHECK_GROUPS[group],
        concurrency
    )
    return results.some((result) => result.exitCode !== 0) ? 1 : 0
}
