import type {
    BuildAttemptState,
    BuildStage,
} from '@deployer/runtime-contracts/modules/builds'

import { isBuilderToolFailed } from '../builder-tool-failed.error'
import { isBuilderUnavailable } from '../builder-unavailable.error'

/**
 * C05 — turning a failed build into an actionable ledger row.
 *
 * The boundary has to keep throwing (the queue maps `RuntimeInvalid` and the
 * deployment's own failure path), so the attempt's failure classification is a
 * projection of the SAME error: its message, the child process exit code when
 * the message names one, and the bounded redacted tail the log pipeline
 * already holds.
 */

export const BUILD_FAILURE_TAIL_LINES = 40

export type ClassifiedBuildFailure = {
    readonly state: Extract<
        BuildAttemptState,
        'failed' | 'unavailable' | 'cancelled'
    >
    readonly stage: BuildStage
    readonly exitCode: number | null
    readonly reason: string
    readonly logTail: string
}

const EXIT_CODE_PATTERNS = [
    /exited with code (\d+)/i,
    /exit code[:=]?\s*(\d+)/i,
    /exited with status (\d+)/i,
    /\(exit (\d+)\)/,
]

/** The child process's exit code when the error text carries one; null otherwise. */
export function buildExitCodeOf(error: unknown): number | null {
    const message = errorMessageOf(error)
    for (const pattern of EXIT_CODE_PATTERNS) {
        const match = pattern.exec(message)
        if (match?.[1] !== undefined) {
            const parsed = Number.parseInt(match[1], 10)
            if (Number.isFinite(parsed)) return parsed
        }
    }
    return null
}

export function errorMessageOf(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        if ('reason' in error && typeof error.reason === 'string') {
            return error.reason
        }
        if ('message' in error && typeof error.message === 'string') {
            return error.message
        }
    }
    if (typeof error === 'string') return error
    return String(error)
}

/**
 * A missing toolchain / unreachable build server is `unavailable` at `detect`
 * with the install hint and the manual path, never `failed`: the build did not
 * run, so blaming the source would be a lie.
 *
 * The typed errors classify THEMSELVES first — a `builder_unavailable` refusal
 * carries its own reason, and a toolchain failure carries its real exit code
 * and bounded tail in structured fields — so classification never depends on
 * parsing a sentence, and the pipeline's captured tail is only the fallback.
 * `unavailableReason` remains the channel for refusals that arrive as a plain
 * `RuntimeInvalid` (the build-server selector), set by the caller at the site
 * that refused.
 */
export function classifyBuildFailure(input: {
    readonly error: unknown
    readonly stage: BuildStage
    readonly logTail: string
    readonly unavailableReason: string | null
}): ClassifiedBuildFailure {
    if (isBuilderUnavailable(input.error)) {
        return {
            state: 'unavailable',
            stage: 'detect',
            exitCode: null,
            reason: input.error.reason,
            logTail: input.logTail,
        }
    }
    if (isBuilderToolFailed(input.error)) {
        return {
            state: 'failed',
            stage: input.error.stage,
            exitCode: input.error.exitCode,
            reason: input.error.reason,
            logTail:
                input.error.logTail === ''
                    ? input.logTail
                    : input.error.logTail,
        }
    }
    if (input.unavailableReason !== null) {
        return {
            state: 'unavailable',
            stage: 'detect',
            exitCode: null,
            reason: input.unavailableReason,
            logTail: input.logTail,
        }
    }
    return {
        state: 'failed',
        stage: input.stage,
        exitCode: buildExitCodeOf(input.error),
        reason: errorMessageOf(input.error),
        logTail: input.logTail,
    }
}
