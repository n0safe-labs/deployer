/**
 * The install job's stdout contract, as JSON Lines.
 *
 * The script (`bun run provision` in the identity image) writes one object per
 * line:
 *
 *   {"type":"step","id":"run_migrations","status":"in_progress","detail":"…"}
 *   {"type":"log","stepId":"run_migrations","line":"…"}
 *   {"type":"done"}                                       ← last line on success
 *   {"type":"failed","stepId":"…","reason":"…"}           ← last line on failure
 *
 * and exits 0 only after `done`. Everything else on stdout (a library banner, a
 * stray `console.log`) is NOISE and is ignored: the contract must survive a
 * dependency that prints.
 */

/** The steps the JOB owns. The orchestrator reports the others itself. */
export const INSTALL_JOB_STEP_IDS = [
    'ensure_empty',
    'run_migrations',
    'seed_initial_data',
] as const

export type InstallJobStepId = (typeof INSTALL_JOB_STEP_IDS)[number]

const STEP_STATUSES = ['in_progress', 'completed', 'skipped', 'failed'] as const

export type InstallJobStepStatus = (typeof STEP_STATUSES)[number]

export type InstallJobLine =
    | {
          readonly type: 'step'
          readonly id: InstallJobStepId
          readonly status: InstallJobStepStatus
          readonly detail?: string
      }
    | {
          readonly type: 'log'
          readonly stepId: InstallJobStepId
          readonly line: string
      }
    | { readonly type: 'done' }
    | {
          readonly type: 'failed'
          readonly stepId?: InstallJobStepId
          readonly reason: string
      }

function isStepId(value: unknown): value is InstallJobStepId {
    return (
        typeof value === 'string' &&
        (INSTALL_JOB_STEP_IDS as readonly string[]).includes(value)
    )
}

function isStepStatus(value: unknown): value is InstallJobStepStatus {
    return (
        typeof value === 'string' &&
        (STEP_STATUSES as readonly string[]).includes(value)
    )
}

/**
 * Parse ONE line. `null` means "not part of the protocol": not JSON, not an
 * object, an unknown `type`, or an id/status outside the contract. Unknown is
 * ignored rather than trusted, so a newer script cannot push an id the stream
 * has no step for.
 */
export function parseInstallJobLine(raw: string): InstallJobLine | null {
    const text = raw.trim()
    if (!text.startsWith('{')) return null

    let value: unknown
    try {
        value = JSON.parse(text)
    } catch {
        return null
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null
    const object = value as Record<string, unknown>

    switch (object.type) {
        case 'step': {
            if (!isStepId(object.id) || !isStepStatus(object.status))
                return null
            return {
                type: 'step',
                id: object.id,
                status: object.status,
                ...(typeof object.detail === 'string' && object.detail !== ''
                    ? { detail: object.detail }
                    : {}),
            }
        }
        case 'log': {
            if (!isStepId(object.stepId) || typeof object.line !== 'string')
                return null
            return { type: 'log', stepId: object.stepId, line: object.line }
        }
        case 'done':
            return { type: 'done' }
        case 'failed': {
            const reason =
                typeof object.reason === 'string' && object.reason.trim() !== ''
                    ? object.reason
                    : 'the install job reported a failure'
            return {
                type: 'failed',
                reason,
                ...(isStepId(object.stepId) ? { stepId: object.stepId } : {}),
            }
        }
        default:
            return null
    }
}

/**
 * Incremental parser: chunks in, complete protocol lines out.
 *
 * A chunk may end mid-line (a pipe splits wherever it likes), so the tail is
 * held until its newline arrives. `flush()` releases a final line that never got
 * one — a script killed after writing `{"type":"done"}` without the `\n`.
 */
export class InstallJobOutputParser {
    private buffer = ''

    push(chunk: string): InstallJobLine[] {
        this.buffer += chunk
        const pieces = this.buffer.split('\n')
        this.buffer = pieces.pop() ?? ''
        return pieces.flatMap((piece) => {
            const parsed = parseInstallJobLine(piece)
            return parsed === null ? [] : [parsed]
        })
    }

    flush(): InstallJobLine[] {
        const rest = this.buffer
        this.buffer = ''
        const parsed = parseInstallJobLine(rest)
        return parsed === null ? [] : [parsed]
    }
}

/** Parse a whole text at once (used when the log has to be re-read). */
export function parseInstallJobOutput(text: string): InstallJobLine[] {
    const parser = new InstallJobOutputParser()
    return [...parser.push(text), ...parser.flush()]
}

export type InstallJobVerdict =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason: string
          readonly stepId?: InstallJobStepId
      }

/**
 * The outcome of a run: SUCCESS = exit 0 AND a terminal `done` line.
 *
 * The LAST terminal line decides (a `failed` followed by a `done` is a script
 * that recovered; the reverse is a script that broke after finishing). Anything
 * that is not success is a failure that carries, in order of preference:
 *   1. the `reason` of the terminal `failed` line,
 *   2. the detail of the last step reported `failed`,
 *   3. "the install job exited with code N".
 */
export function judgeInstallRun(
    exitCode: number,
    lines: readonly InstallJobLine[]
): InstallJobVerdict {
    const terminal = [...lines]
        .reverse()
        .find((line) => line.type === 'done' || line.type === 'failed')

    if (terminal?.type === 'failed') {
        return {
            ok: false,
            reason: terminal.reason,
            ...(terminal.stepId === undefined
                ? {}
                : { stepId: terminal.stepId }),
        }
    }
    if (exitCode === 0 && terminal?.type === 'done') return { ok: true }

    const failedStep = [...lines]
        .reverse()
        .find(
            (line): line is Extract<InstallJobLine, { type: 'step' }> =>
                line.type === 'step' &&
                line.status === 'failed' &&
                line.detail !== undefined
        )
    if (failedStep?.detail !== undefined) {
        return { ok: false, reason: failedStep.detail, stepId: failedStep.id }
    }

    return {
        ok: false,
        reason:
            exitCode === 0
                ? 'the install job exited with code 0 without reporting that it finished'
                : `the install job exited with code ${String(exitCode)}`,
    }
}
