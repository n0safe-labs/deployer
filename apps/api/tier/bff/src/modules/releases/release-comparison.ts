import type { ReleaseComparison } from '@deployer/bff-contracts'
import type { Deployment } from '@deployer/contracts-entities'

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** The manifest's env refs are `{ ref, hash }`; only the KEY/hash pair is compared. */
function environmentHashes(
    manifest: Record<string, unknown> | null | undefined
): Record<string, string> {
    const variables = isRecord(manifest?.environmentVariables)
        ? manifest.environmentVariables
        : null
    if (variables === null) return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(variables)) {
        if (!isRecord(value)) continue
        const hash = value['hash']
        const ref = value['ref']
        if (typeof hash === 'string' && hash !== '') {
            out[key] = hash
        } else if (typeof ref === 'string' && ref !== '') {
            // Pre-hash rows still carry a ref; a ref change is a real change.
            out[key] = ref
        }
    }
    return out
}

function planHashOf(
    manifest: Record<string, unknown> | null | undefined
): string | null {
    const hash = manifest?.['planHash']
    return typeof hash === 'string' && hash !== '' ? hash : null
}

function imageOf(run: Deployment): string | null {
    return run.imageDigest ?? run.containerImage ?? null
}

function changed(from: string | null, to: string | null): boolean {
    return from !== to
}

/**
 * A release is a sealed plan. Comparing it with the previous SUCCESSFUL release
 * answers "what actually changed" without claiming a value-level env diff: the
 * manifest only carries references and hashes, by design.
 */
export function compareReleases(
    current: Deployment,
    previous: Deployment | null
): ReleaseComparison | null {
    if (previous === null) return null

    const currentEnv = environmentHashes(current.releaseManifest)
    const previousEnv = environmentHashes(previous.releaseManifest)
    const keys = new Set([
        ...Object.keys(currentEnv),
        ...Object.keys(previousEnv),
    ])
    const added: string[] = []
    const removed: string[] = []
    const changedKeys: string[] = []
    for (const key of [...keys].sort()) {
        const before = previousEnv[key]
        const after = currentEnv[key]
        if (before === undefined && after !== undefined) added.push(key)
        else if (before !== undefined && after === undefined) removed.push(key)
        else if (before !== after) changedKeys.push(key)
    }

    const currentCommit = current.sourceConfig?.commitSha ?? null
    const previousCommit = previous.sourceConfig?.commitSha ?? null
    const currentBranch = current.sourceConfig?.branch ?? null
    const previousBranch = previous.sourceConfig?.branch ?? null
    const currentImage = imageOf(current)
    const previousImage = imageOf(previous)
    const currentPlan = planHashOf(current.releaseManifest)
    const previousPlan = planHashOf(previous.releaseManifest)

    return {
        previousReleaseId: previous.id,
        previousCreatedAt: new Date(previous.createdAt).toISOString(),
        commit:
            currentCommit === null && previousCommit === null
                ? null
                : {
                      from: previousCommit,
                      to: currentCommit,
                      repositoryUrl:
                          current.sourceConfig?.repositoryUrl ??
                          previous.sourceConfig?.repositoryUrl ??
                          null,
                  },
        branch: {
            from: previousBranch,
            to: currentBranch,
            changed: changed(previousBranch, currentBranch),
        },
        image: {
            from: previousImage,
            to: currentImage,
            changed: changed(previousImage, currentImage),
        },
        planHash: {
            from: previousPlan,
            to: currentPlan,
            changed: changed(previousPlan, currentPlan),
        },
        environment: {
            added,
            removed,
            changed: changedKeys,
        },
    }
}
