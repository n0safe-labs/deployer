import type {
    PreviewDependencyMode,
    PreviewRunDependency,
    PreviewRunPlan,
} from '@deployer/runtime-contracts'

/**
 * PROJ-164: build the PREVIEW RUN plan a pull request deploys.
 *
 * Fleet owns the PR lifecycle, so it is where the plan is resolved: the stored dependency graph
 * (`service_dependencies`) says which services the PR's service needs and how each hop is resolved
 * (its `target_config`). This module only ASSEMBLES the plan the runtime executes — it never
 * deploys, never writes, and never guesses a value it was not given.
 *
 * Pure on purpose: the graph read is the repository's job, so the assembly is testable as data.
 * A graph it cannot express is answered with a reason, never with a partial plan: fleet then says
 * why instead of deploying one service and calling it a run.
 */

/** One stored `service_dependencies` edge, normalised at the data boundary. */
export type PreviewDependencyEdge = {
    readonly serviceId: string
    readonly dependsOnServiceId: string
    readonly isRequired: boolean
    /** The target's project: a preview never spans projects. */
    readonly dependsOnProjectId: string
    readonly targetConfig: {
        readonly mode: PreviewDependencyMode
        /** Env values the CONSUMER receives from this hop. */
        readonly link: Record<string, string>
        readonly seed: 'none' | 'schema' | 'latest-backup'
    }
}

export type PreviewRunPlanOutcome =
    | { readonly plan: PreviewRunPlan; readonly reason: null }
    | { readonly plan: null; readonly reason: string }

const cannotBuild = (reason: string): PreviewRunPlanOutcome => ({
    plan: null,
    reason,
})

/** Modes whose resource the run CREATES; every other mode only links what exists. */
const ownsMode = (mode: PreviewDependencyMode): boolean =>
    mode === 'isolated' || mode === 'ephemeral'

/**
 * The plan for a preview of `rootServiceId`, or the reason it has none.
 *
 * The root is the PR's own service and is always OWNED (`isolated`): the step this run exists for.
 * Every dependency keeps the mode its edge stores, so a shared/staging hop is linked and never
 * touched. Keys are service ids — the graph the runtime orders is keyed the same way.
 */
export function buildPreviewRunPlan(input: {
    readonly rootServiceId: string
    readonly projectId: string
    readonly edges: readonly PreviewDependencyEdge[]
}): PreviewRunPlanOutcome {
    const byConsumer = new Map<string, PreviewDependencyEdge[]>()
    for (const edge of input.edges) {
        const edges = byConsumer.get(edge.serviceId)
        if (edges) edges.push(edge)
        else byConsumer.set(edge.serviceId, [edge])
    }

    if (!byConsumer.has(input.rootServiceId)) {
        return cannotBuild(
            `service '${input.rootServiceId}' has no dependency topology; there is no preview graph to run`
        )
    }

    type PlanNode = {
        mode: PreviewDependencyMode
        seed: 'none' | 'schema' | 'latest-backup'
        dependsOn: string[]
    }
    const nodes = new Map<string, PlanNode>()
    nodes.set(input.rootServiceId, {
        mode: 'isolated',
        seed: 'none',
        dependsOn: [],
    })
    const links: Record<string, Record<string, string>> = {}

    const pending = [input.rootServiceId]
    while (pending.length > 0) {
        const key = pending.shift()
        if (key === undefined) break
        const node = nodes.get(key)
        if (node === undefined) continue

        for (const edge of byConsumer.get(key) ?? []) {
            const target = edge.dependsOnServiceId
            const config = edge.targetConfig
            if (edge.dependsOnProjectId !== input.projectId) {
                return cannotBuild(
                    `dependency '${target}' of '${key}' belongs to another project; a preview run cannot span projects`
                )
            }
            // `service_dependencies.target_config` has no place for the URL an external hop links.
            if (config.mode === 'external') {
                return cannotBuild(
                    `dependency '${target}' of '${key}' is external, but its target_config carries no externalUrl to link`
                )
            }

            const existing = nodes.get(target)
            if (existing !== undefined && existing.mode !== config.mode) {
                return cannotBuild(
                    `dependency '${target}' is '${existing.mode}' for one consumer and '${config.mode}' for '${key}'`
                )
            }
            if (existing === undefined) {
                nodes.set(target, {
                    mode: config.mode,
                    seed: config.seed,
                    dependsOn: [],
                })
                // A REUSED hop is terminal, exactly as the topology resolver's
                // `shared`/`staging` branches are: this run does not deploy it, so
                // nothing under it belongs to the run either. Expanding it would
                // create resources for a service the preview never talks to.
                if (ownsMode(config.mode)) pending.push(target)
            }
            if (!node.dependsOn.includes(target)) node.dependsOn.push(target)

            const link = { ...(links[target] ?? {}) }
            for (const [name, value] of Object.entries(config.link)) {
                if (link[name] !== undefined && link[name] !== value) {
                    return cannotBuild(
                        `dependency '${target}' links '${name}' to two different values`
                    )
                }
                link[name] = value
            }
            links[target] = link
        }
    }

    const dependencies: PreviewRunDependency[] = [...nodes].map(
        ([key, node]) => ({
            key,
            serviceId: key,
            dependsOn: node.dependsOn,
            mode: node.mode,
            kind: 'service',
            seed: node.seed,
            externalUrl: null,
            resourceId: null,
        })
    )

    return {
        plan: {
            projectId: input.projectId,
            rootKey: input.rootServiceId,
            dependencies,
            links,
        },
        reason: null,
    }
}
