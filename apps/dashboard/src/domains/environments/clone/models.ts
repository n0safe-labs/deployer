import type {
    EnvironmentCloneInclude,
    EnvironmentCloneManifestOutput,
    EnvironmentCloneSkipped,
} from '@deployer/bff-contracts/modules/environments-clone'

export type {
    EnvironmentCloneInclude,
    EnvironmentCloneManifestInput,
    EnvironmentCloneManifestOutput,
    EnvironmentCloneSkipped,
    EnvironmentCloneSkippedKind,
} from '@deployer/bff-contracts/modules/environments-clone'

/** Every include flag on: the manifest then reports only row-level skips. */
export const CLONE_INCLUDE_DEFAULTS: EnvironmentCloneInclude = {
    variables: true,
    secretReferences: true,
    services: true,
    config: true,
}

/** The human label of one skipped row kind, for the result view. */
export const CLONE_SKIPPED_KIND_LABELS: Record<
    EnvironmentCloneSkipped['kind'],
    string
> = {
    variable: 'Variable',
    secretReference: 'Secret reference',
    service: 'Service',
}

/**
 * The sentence a refused clone is surfaced with.
 *
 * Typed refusals (name taken, source missing) reach the browser as oRPC
 * errors whose `message` is the server's public sentence — including the
 * literal refusal code. This renders that sentence verbatim; it never
 * invents success copy for a failure.
 */
export function cloneErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message
    }
    if (error !== null && typeof error === 'object') {
        const candidate = error as {
            message?: unknown
            data?: { message?: unknown }
        }
        if (typeof candidate.data?.message === 'string') {
            return candidate.data.message
        }
        if (typeof candidate.message === 'string' && candidate.message !== '') {
            return candidate.message
        }
    }
    return 'The clone was refused and nothing was copied. Try again, or check the environment name.'
}

/** One display line per skipped row, in the manifest's own order. */
export function skippedLines(
    skipped: readonly EnvironmentCloneSkipped[]
): string[] {
    return skipped.map(
        (row) =>
            `${CLONE_SKIPPED_KIND_LABELS[row.kind]} "${row.name}" was not copied: ${row.reason}`
    )
}

/** The copied counts as display rows, in manifest order. */
export function copiedLines(
    manifest: Pick<EnvironmentCloneManifestOutput, 'copied'>
): { label: string; value: string }[] {
    return [
        {
            label: 'Configuration',
            value: manifest.copied.config ? 'copied' : 'not copied',
        },
        { label: 'Variables', value: String(manifest.copied.variables) },
        {
            label: 'Secret references',
            value: String(manifest.copied.secretReferences),
        },
        { label: 'Services', value: String(manifest.copied.services) },
    ]
}
