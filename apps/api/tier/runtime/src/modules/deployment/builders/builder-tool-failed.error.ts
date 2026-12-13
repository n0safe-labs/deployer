import { domainError } from '@n0safe-labs/effect-core'

/**
 * C05 — the builder toolchain ran and failed. Carries the facts the attempt
 * ledger needs in structured fields, not a sentence a later regex has to mine:
 * the child process's `exitCode` (null when it was killed by `signal`), the
 * pipeline `stage` it belongs to, and `logTail` — the last lines of its
 * output, already redacted and bounded (see `runToolchain`).
 *
 * `reason` keeps the historic sentence shape (`exited with code N: <tail>`)
 * because deployment logs and the exit-code patterns in `build-failure.ts`
 * read it; the structured fields are what the ledger persists.
 */
export class BuilderToolFailed extends domainError(
    'BuilderToolFailed',
    'bad_gateway'
)<{
    readonly tool: string
    readonly builderType: string | null
    readonly stage: 'build'
    readonly exitCode: number | null
    readonly signal: string | null
    readonly logTail: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Structural guard: the tag survives a duplicated module copy, `instanceof` might not. */
export function isBuilderToolFailed(
    error: unknown
): error is BuilderToolFailed {
    return (
        typeof error === 'object' &&
        error !== null &&
        '_tag' in error &&
        error._tag === 'BuilderToolFailed'
    )
}
