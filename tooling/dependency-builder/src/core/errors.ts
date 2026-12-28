/**
 * Error types for the dependency-builder.
 *
 * Each carries the data needed to act on it, so a failure names the package or
 * path that caused it rather than just saying something went wrong.
 */

/** Upper bound on captured child output kept in an error message/property. */
export const BUILD_OUTPUT_TAIL_LIMIT = 8 * 1024

/** Keep only the tail of `text`, bounded to `limit` characters. */
export function boundedTail(
    text: string,
    limit = BUILD_OUTPUT_TAIL_LIMIT
): string {
    if (limit <= 0) return ''
    if (text.length <= limit) return text
    return text.slice(text.length - limit)
}

const ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

function trimTaskId(task: string): string {
    return task.replace(/[:.,;)\]]+$/, '')
}

function taskIdFromLine(line: string): string | undefined {
    const match = line.match(
        /([@A-Za-z0-9][A-Za-z0-9._/@-]*#[A-Za-z0-9._:-]+)/
    )
    return match?.[1] === undefined ? undefined : trimTaskId(match[1])
}

/**
 * Extract the failed Turbo task id (`@pkg#task`) from CLI output.
 *
 * Turbo prints the task id in its `ERROR  @pkg#task: ...` lines and in the
 * trailing `Failed: @pkg#task` summary; task-prefixed diagnostic lines work too.
 * Pure and lenient, so a truncated tail still yields a task when one is present.
 */
export function failedTaskFromOutput(output: string): string | undefined {
    const plain = output.replace(ANSI_ESCAPE, '')
    const lines = plain.split(/\r?\n/)

    for (const line of lines) {
        if (!/\bFailed\s*:/.test(line)) continue
        const task = taskIdFromLine(line)
        if (task !== undefined) return task
    }

    for (const line of lines) {
        if (!/\bERROR\b/.test(line)) continue
        const task = taskIdFromLine(line)
        if (task !== undefined) return task
    }

    for (const line of lines) {
        const match = line.match(
            /^\s*([@A-Za-z0-9][^\s:]*#[A-Za-z0-9._:-]+):/
        )
        if (match?.[1] !== undefined) return trimTaskId(match[1])
    }

    return undefined
}

/**
 * Turbo could not answer with a build graph.
 *
 * The CLI is the graph: the detector no longer walks manifests to decide what an
 * application is, so a Turbo that cannot run (missing binary, a `turbo.json` it
 * refuses, a non-zero exit) is a hard failure rather than something to work around.
 */
export class TurboGraphError extends Error {
    constructor(
        readonly command: readonly string[],
        readonly exitCode: number,
        /** The CLI's own diagnostics, so the cause is not lost behind "it exited". */
        readonly stderr: string
    ) {
        super(
            `Turbo could not resolve the build graph (exit ${String(exitCode)}): turbo ${command.join(' ')}` +
                (stderr.trim() === '' ? '' : `\n${stderr.trim()}`)
        )
        this.name = 'TurboGraphError'
    }
}

export class WorkspaceScanError extends Error {
    constructor(
        message: string,
        readonly root: string
    ) {
        super(message)
        this.name = 'WorkspaceScanError'
    }
}

/**
 * No application could be resolved from the repository graph.
 *
 * The detector reads Turbo's build graph, so this means the repository itself
 * declares no application (a workspace under `apps/` that nothing imports) — the
 * union would be empty and every application would fail later with a
 * missing-package error far from the cause.
 */
export class NoEnabledApplicationsError extends Error {
    constructor(readonly detail: string) {
        super(
            `No enabled applications: ${detail}. ` +
                'An application is a workspace under apps/ that no other workspace depends on; Turbo reports the graph.'
        )
        this.name = 'NoEnabledApplicationsError'
    }
}

export class UnknownWorkspaceError extends Error {
    constructor(
        readonly workspaceName: string,
        readonly known: readonly string[]
    ) {
        super(
            `Workspace "${workspaceName}" is not part of the repository. ` +
                `Known workspaces: ${known.slice(0, 10).join(', ')}${known.length > 10 ? ', …' : ''}`
        )
        this.name = 'UnknownWorkspaceError'
    }
}

export interface BuildFailedDetails {
    /** Turbo task id, e.g. `@deployer/bff-contracts#build:types`. */
    readonly task?: string
    /** Tail of the child's combined stdout+stderr. Bounded by the constructor. */
    readonly stderrTail?: string
}

export class BuildFailedError extends Error {
    readonly task?: string
    readonly stderrTail?: string

    constructor(
        readonly command: readonly string[],
        readonly exitCode: number,
        details: BuildFailedDetails = {}
    ) {
        const task = details.task?.trim()
        const rawTail = details.stderrTail ?? ''
        const tail = boundedTail(rawTail)
        const hasTail = tail.trim() !== ''
        const lines = [
            `Command failed with exit code ${String(exitCode)}: ${command.join(' ')}`,
        ]

        if (task !== undefined && task !== '') lines.push(`Failed task: ${task}`)
        if (hasTail) lines.push(`Output tail:\n${tail}`)

        super(lines.join('\n'))
        this.name = 'BuildFailedError'
        if (task !== undefined && task !== '') this.task = task
        if (hasTail) this.stderrTail = tail
    }
}

/** Published output was not complete/resolvable when the gate was about to open. */
export class PublicationError extends Error {
    constructor(readonly missing: readonly string[]) {
        super(
            `Published output is incomplete for ${String(missing.length)} package(s): ${missing.join(', ')}`
        )
        this.name = 'PublicationError'
    }
}

/**
 * Format any thrown value into a complete fatal diagnostic.
 *
 * Always returns text ending in exactly one newline: the writer can hand the
 * whole block to stderr synchronously before exiting, so the next process line
 * never shares a line with the error.
 */
export function formatFatalError(err: unknown): string {
    let text: string

    if (err instanceof Error) {
        const stack = typeof err.stack === 'string' ? err.stack : ''
        const headline =
            err.name !== '' && err.message !== ''
                ? `${err.name}: ${err.message}`
                : err.message || err.name || 'Error'

        if (stack.trim() !== '') {
            text = stack
            if (err.message !== '' && !stack.includes(err.message)) {
                text = `${headline}\n${stack}`
            }
        } else {
            text = headline
        }

        if (err instanceof BuildFailedError) {
            if (err.task !== undefined && !text.includes(err.task)) {
                text += `\nFailed task: ${err.task}`
            }
            if (
                err.stderrTail !== undefined &&
                !text.includes(err.stderrTail)
            ) {
                text += `\nOutput tail:\n${err.stderrTail}`
            }
        }
    } else if (typeof err === 'string') {
        text = err
    } else {
        try {
            text = JSON.stringify(err) ?? String(err)
        } catch {
            text = String(err)
        }
    }

    return `${text.replace(/[\r\n]+$/, '')}\n`
}
