import { canonicalJson } from './json'

import type { ImpactItem } from './impact'
import type { CapabilityFacts } from './ids'

/**
 * The artifact graph the impact engine compares (`21-settings-diff-engine.md` §4,
 * `21b-impact-algorithm.md` §2).
 *
 * The runtime fills this from the SAME resolved deployment input its runner consumes; the diff
 * below never reads settings. That is what keeps "the preview said scale-only" and "deploy
 * recreated it" from both being true. Until the runner extraction lands (S3), the adapter that
 * builds this lives beside the resolver; the comparison itself is complete here.
 */
export type WorkloadArtifacts = {
    readonly runner: string
    readonly image: string | null
    readonly command: readonly string[] | null
    readonly replicas: number | null
    readonly resources: {
        readonly cpu?: number
        readonly memory?: number
        readonly cpuReserve?: number
        readonly memoryReserve?: number
    }
    /** Secret values are masked before the comparison; presence still changes the workload. */
    readonly env: Readonly<Record<string, string>>
    readonly mounts: readonly {
        readonly type: string
        readonly source: string
        readonly target: string
    }[]
    readonly ports: readonly {
        readonly container: number
        readonly published?: number
    }[]
    readonly health: {
        readonly enabled: boolean
        readonly path?: string
        readonly intervalSeconds?: number
        readonly timeoutSeconds?: number
        readonly retries?: number
        readonly method?: string
        readonly scheme?: string
        readonly host?: string
        readonly port?: number
        readonly startPeriodSeconds?: number
        readonly expectedStatus?: number
        readonly expectedText?: string
        readonly command?: string
    } | null
    readonly placement: {
        readonly constraints: readonly string[]
        readonly strategy?: string
    } | null
    readonly routes: readonly {
        readonly host: string
        readonly path?: string
        readonly middlewares: readonly string[]
    }[]
}

const mountKey = (mount: WorkloadArtifacts['mounts'][number]) =>
    `${mount.type}:${mount.target}`

const sameStringSet = (left: readonly string[], right: readonly string[]) =>
    canonicalJson([...left].sort()) === canonicalJson([...right].sort())

const routesEqual = (
    left: readonly WorkloadArtifacts['routes'][number][],
    right: readonly WorkloadArtifacts['routes'][number][]
) =>
    canonicalJson(
        [...left].sort((a, b) => a.host.localeCompare(b.host))
    ) ===
    canonicalJson([...right].sort((a, b) => a.host.localeCompare(b.host)))

/**
 * Compare two resolved workloads and name every affected artifact.
 *
 * Recreate is a runner capability, not a severity choice: the docker runner replaces the
 * container for any spec change, while swarm rolls it with start-first.
 */
export function diffWorkloads(
    before: WorkloadArtifacts,
    after: WorkloadArtifacts,
    path = 'settings'
): readonly ImpactItem[] {
    const items: ImpactItem[] = []
    const add = (item: Omit<ImpactItem, 'path'> & { path?: string }) =>
        items.push({ path: item.path ?? path, ...item })

    const recreate = before.runner !== after.runner || after.runner === 'docker'

    if (before.runner !== after.runner) {
        add({
            severity: 'recreate',
            artifact: 'runner',
            explanation: `The service moves from the ${before.runner} runner to ${after.runner}; the old workload is replaced, not updated.`,
        })
    }

    const imageChanged = before.image !== after.image
    const commandChanged =
        canonicalJson(before.command) !== canonicalJson(after.command)
    const envChanged = canonicalJson(before.env) !== canonicalJson(after.env)

    if (imageChanged) {
        add({
            severity: recreate ? 'recreate' : 'rollout',
            artifact: 'container.image',
            explanation: `The image changes from ${before.image ?? 'none'} to ${after.image ?? 'none'}.`,
        })
    }
    if (commandChanged) {
        add({
            severity: recreate ? 'recreate' : 'rollout',
            artifact: 'container.command',
            explanation: 'The start command changes.',
        })
    }
    if (envChanged) {
        add({
            severity: recreate ? 'recreate' : 'rollout',
            artifact: 'container.env',
            explanation: 'Environment values change; new tasks are started with them.',
        })
    }

    if (
        before.replicas !== after.replicas &&
        !imageChanged &&
        !commandChanged &&
        !envChanged
    ) {
        add({
            severity: 'scale',
            artifact: 'container.replicas',
            explanation: `Replicas change from ${String(before.replicas ?? 1)} to ${String(after.replicas ?? 1)}.`,
        })
    }

    if (
        canonicalJson(before.resources) !== canonicalJson(after.resources) ||
        canonicalJson(before.health) !== canonicalJson(after.health) ||
        canonicalJson(before.placement) !== canonicalJson(after.placement)
    ) {
        const artifact = canonicalJson(before.health) !== canonicalJson(after.health)
            ? 'container.healthcheck'
            : canonicalJson(before.placement) !== canonicalJson(after.placement)
              ? 'container.placement'
              : 'container.resources'
        add({
            severity: recreate ? 'recreate' : 'rollout',
            artifact,
            explanation:
                artifact === 'container.healthcheck'
                    ? 'The health probe changes; tasks are replaced to adopt it.'
                    : artifact === 'container.placement'
                      ? 'Placement constraints change; tasks may move to other nodes.'
                      : 'CPU or memory limits change; tasks are replaced with the new limits.',
        })
    }

    const beforeMounts = new Set(before.mounts.map(mountKey))
    const afterMounts = new Set(after.mounts.map(mountKey))
    const removedMounts = before.mounts.filter(
        (mount) => !afterMounts.has(mountKey(mount))
    )
    const addedMounts = after.mounts.filter(
        (mount) => !beforeMounts.has(mountKey(mount))
    )
    for (const mount of removedMounts) {
        add({
            severity: 'destructive',
            artifact: 'container.mount',
            explanation: `${mount.target} is no longer attached; data written there is not reachable from the service afterwards.`,
            destructive: true,
            confirmation: true,
        })
    }
    if (addedMounts.length > 0) {
        add({
            severity: recreate ? 'recreate' : 'rollout',
            artifact: 'container.mount',
            explanation: `New mounts: ${addedMounts.map((mount) => mount.target).join(', ')}.`,
        })
    }

    if (canonicalJson(before.ports) !== canonicalJson(after.ports)) {
        add({
            severity: recreate ? 'recreate' : 'rollout',
            artifact: 'container.ports',
            explanation: 'Published ports change; the workload and its routing follow.',
        })
    }

    if (!routesEqual(before.routes, after.routes)) {
        add({
            severity: 'route',
            artifact: 'ingress.routes',
            explanation: 'Hosts, paths or middleware chains change; no task is replaced.',
        })
    }

    if (items.length === 0) {
        add({
            severity: 'noop',
            artifact: 'workload',
            explanation: 'Nothing about the running workload changes.',
        })
    }

    return items
}

/** Approval is a gate on the target environment, independent of the artifact diff. */
export function approvalItem(facts: CapabilityFacts): ImpactItem | null {
    if (facts.environmentKind !== 'production') return null
    if (facts.requesterRole === 'owner' && !facts.soleMember) return null
    return {
        severity: 'approval',
        path: 'environment.production',
        artifact: 'deployment.approval',
        explanation:
            'A production release needs approval from someone who can decide it.',
    }
}
