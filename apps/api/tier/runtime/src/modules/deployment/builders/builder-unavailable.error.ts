import { domainError } from '@n0safe-labs/effect-core'

/**
 * C05 — the builder exists, but this node cannot run it right now: its
 * toolchain binary is missing (or stopped being executable between the probe
 * and the spawn), or a labelled build server could not be used.
 *
 * `code: 'builder_unavailable'` is the value a client switches on; `kind`
 * stays `dependency_missing` so the transport maps it like every other
 * "the environment lacks a dependency" refusal. This error NEVER carries an
 * image or a digest: a build that did not run produced nothing, and inventing
 * a tag or a `sha256:` for it would let a replay launch bytes nobody built.
 */
export class BuilderUnavailable extends domainError(
    'BuilderUnavailable',
    'dependency_missing'
)<{
    readonly code: 'builder_unavailable'
    readonly builderType: string
    readonly tool: string | null
    readonly installHint: string | null
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export const builderUnavailable = (input: {
    readonly builderType: string
    readonly tool?: string | null | undefined
    readonly installHint?: string | null | undefined
    readonly reason: string
}): BuilderUnavailable =>
    new BuilderUnavailable({
        code: 'builder_unavailable',
        builderType: input.builderType,
        tool: input.tool ?? null,
        installHint: input.installHint ?? null,
        reason: input.reason,
    })

/** Structural guard: the tag survives a duplicated module copy, `instanceof` might not. */
export function isBuilderUnavailable(
    error: unknown
): error is BuilderUnavailable {
    return (
        typeof error === 'object' &&
        error !== null &&
        '_tag' in error &&
        error._tag === 'BuilderUnavailable' &&
        'code' in error &&
        (error as { code?: unknown }).code === 'builder_unavailable'
    )
}
