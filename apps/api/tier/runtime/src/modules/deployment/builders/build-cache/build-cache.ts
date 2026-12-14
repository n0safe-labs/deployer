import { createHash } from 'node:crypto'

import type { RegistryPushConfig } from '../registry-config'

/**
 * DEPLOY-050 — where a build's cache is stored and how a repeat build of the same
 * commit is recognised.
 *
 * Cache identity is derived from the SERVICE and the BRANCH, never from a shared
 * repository-wide name: two services of one project must not seed each other's
 * layers (a shared cache can leak a previous tenant's build output into a new
 * image), and a branch rebuild must not evict the default branch's cache.
 */
export type BuildCacheRefs = {
    /** What the engine imports layers from; empty when there is no registry. */
    readonly importRefs: readonly string[]
    /** BuildKit cache exporters; empty when there is no registry. */
    readonly exportRefs: readonly string[]
}

const MAX_TAG_PART = 40

/** Docker reference characters only; a slash or colon in a branch name is not a tag. */
function slug(value: string, max: number): string {
    return (
        value
            .toLowerCase()
            .replace(/[^a-z0-9_.-]/g, '-')
            .slice(0, max)
            .replace(/[-_.]+$/, '') || 'x'
    )
}

/**
 * The BuildKit cache exporters for one build.
 *
 * With no `DEPLOYER_REGISTRY` there is nothing to export to: the service's previous
 * image tag (`createImageCacheTag`) is the whole cache, which is what a single-node
 * install needs. With a registry, the cache survives image pruning and is shared by
 * every node that runs the build.
 */
export function buildCacheRefs(input: {
    readonly registry: RegistryPushConfig | null
    readonly serviceId: string
    readonly branch?: string | null
}): BuildCacheRefs {
    if (input.registry === null) {
        return { importRefs: [], exportRefs: [] }
    }
    const ref =
        `${input.registry.prefix}/deployer/${slug(input.serviceId, 24)}` +
        `:buildcache-${slug(input.branch ?? 'default', MAX_TAG_PART)}`
    return {
        importRefs: [`type=registry,ref=${ref}`],
        // `mode=max` keeps intermediate layers too: those are the expensive ones to rebuild.
        exportRefs: [`type=registry,ref=${ref},mode=max`],
    }
}

/**
 * The local tag a successful build leaves so a repeat build of the SAME commit can be
 * skipped instead of rebuilt. It carries the builder and a hash of the inputs that change
 * the image without changing the commit — the custom commands and the build args: editing
 * either would otherwise reuse an image nobody asked for.
 *
 * A build SECRET is deliberately not hashed: it must not be baked into a tag (or any other
 * derived name), and a rotated token should not invalidate a commit's image.
 */
export function createCommitImageTag(input: {
    readonly serviceId: string
    readonly commitSha: string
    readonly builder: string
    readonly customCommands?: object | null
    readonly buildArgs?: Readonly<Record<string, string>> | null
    /**
     * FEAT-046: the applied overlays, by path + SHA-256. A changed patch changes
     * the image even when the commit did not; content itself never reaches a tag.
     */
    readonly patches?:
        readonly { readonly path: string; readonly sha256: string }[] | null
    /**
     * C05: the requested platform/target stage also change the image a commit
     * produces, so they join the identity hash — reusing a host-platform image
     * for an `linux/arm64` request (or the wrong stage) would run the wrong bytes.
     */
    readonly platform?: string | null
    readonly targetStage?: string | null
}): string {
    const inputsHash = createHash('sha256')
        .update(
            JSON.stringify({
                customCommands: input.customCommands ?? null,
                buildArgs: input.buildArgs ?? null,
                ...(input.patches !== undefined &&
                input.patches !== null &&
                input.patches.length > 0
                    ? {
                          patches: input.patches.map((patch) => ({
                              path: patch.path,
                              sha256: patch.sha256,
                          })),
                      }
                    : {}),
                ...(input.platform ? { platform: input.platform } : {}),
                ...(input.targetStage
                    ? { targetStage: input.targetStage }
                    : {}),
            })
        )
        .digest('hex')
        .slice(0, 8)
    const tag = [
        `sha-${slug(input.commitSha, 12)}`,
        slug(input.builder, 24),
        inputsHash,
    ].join('-')
    return `deployer/${slug(input.serviceId, 24)}:${tag}`
}
