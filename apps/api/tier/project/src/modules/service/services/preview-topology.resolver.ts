import type {
    PreviewSourceTemplate,
    PreviewDatabaseStrategy,
} from '@deployer/contracts-entities'
import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import type { ResolvedPreviewNode } from '@deployer/project-contracts/modules/service/preview-topology/resolve'

/**
 * PURE preview-topology resolver (dry-run).
 *
 * Walks the dependency graph of a service and shows how a preview WOULD
 * resolve each linked service — WITHOUT deploying anything. The run plan
 * (`preview-run.plan.ts`) turns this into intents; this is the read-model.
 *
 * Resolution rules (per hop):
 *  - ROOT: the requested service.
 *  - SHARED: reuse a long-lived instance (`targetServiceId`/`targetEnvironment`).
 *    Nothing is created; teardown owns nothing.
 *  - STAGING: reuse the dependency's staging instance. Nothing is created.
 *  - ISOLATED: create one per preview; teardown with the preview, then recurse
 *    into the dependency's own policy.
 *  - EPHEMERAL: create per run; teardown with the run.
 *  - EXTERNAL: link an external URL/credential. Nothing is created.
 *  - LINKED-PREVIEW (legacy) = isolated; FIXED (legacy) = staging with an
 *    explicit environment.
 *  - MOCK: replace the dependency with a mock service. The swap is validated:
 *    mock.implements.contractRef must equal the replaced service's
 *    implementsContract.contractRef. A mock with no contract replacing a
 *    service that declares one FAILS.
 *  - DERIVE: resolve environment from an input key (e.g. pullRequestNumber),
 *    fallback if absent.
 *
 * Cycle guard: a visited service is not re-expanded (returns a terminal node).
 */

export type TopologyServiceRecord = {
    id: string
    name: string
    /** The contract this service implements (DI semantics). */
    implementsContract?: { contractRef: string; compatibility?: string } | null
    /** Per-service preview template (backendResolution + linkedServices). */
    preview?: {
        backendResolution?: PreviewSourceTemplate['backendResolution']
        linkedServices?: PreviewSourceTemplate['linkedServices']
    } | null
}

export type TopologyDependencyEdge = {
    serviceId: string
    dependsOnServiceId: string
    isRequired: boolean
    /**
     * PROJ-164 per-EDGE policy (`service_dependencies.target_config`). It is
     * declared by this consumer, so it beats the dependency's own template; a
     * plain `shared` is the schema default and therefore defers to it.
     */
    targetConfig?: ServiceDependencyTargetConfig
}

export type TopologyResolveInput = {
    environment: string
    pullRequestNumber?: number
    branch?: string
}

/** Project contract registry: contractRef → source/version. */
export type ContractRegistry = Record<string, unknown>

export type TopologyContext = {
    /** serviceId → service record. */
    services: Map<string, TopologyServiceRecord>
    /** serviceId → dependency edges. */
    deps: Map<string, TopologyDependencyEdge[]>
    /** Project contracts (contractRef → def). */
    contracts: ContractRegistry
    input: TopologyResolveInput
}

export type ResolveResult = {
    nodes: ResolvedPreviewNode[]
    contracts: string[]
}

/**
 * Resolve the preview topology for `rootId` under the given context.
 * Emits a FLAT node list (root first) — each node carries depth + path so the
 * UI can rebuild the tree.
 */
export function resolvePreviewTopology(
    rootId: string,
    ctx: TopologyContext
): ResolveResult {
    const visited = new Set<string>()
    const contracts = Object.keys(ctx.contracts)
    const nodes: ResolvedPreviewNode[] = []

    const emit = (node: ResolvedPreviewNode): void => {
        nodes.push(node)
    }

    const resolveNode = (
        serviceId: string,
        kind: 'root' | 'linked-preview',
        depth: number,
        path: string
    ): void => {
        const service = ctx.services.get(serviceId)
        const base: ResolvedPreviewNode = {
            serviceId,
            serviceName: service?.name ?? serviceId,
            resolution: kind,
            depth,
            path,
            ...(kind === 'root' ? { teardown: 'preview' as const } : {}),
        }
        if (!service) {
            base.reason = 'Service not found in context'
            emit(base)
            return
        }
        base.serviceName = service.name

        if (visited.has(serviceId)) {
            base.reason = 'Cycle guard — already expanded'
            emit(base)
            return
        }
        visited.add(serviceId)
        emit(base)

        // `kind` is the parameter's own union ("root" | "linked-preview"), so this used to be an always-true guard.
        {
            const edges = ctx.deps.get(serviceId) ?? []
            const resolution = service.preview?.backendResolution

            for (const edge of edges) {
                resolveDependency(
                    edge.dependsOnServiceId,
                    resolution,
                    edge,
                    depth,
                    path,
                    serviceId
                )
            }

            for (const linked of service.preview?.linkedServices ?? []) {
                if (visited.has(linked.serviceId)) continue
                visited.add(linked.serviceId)
                const linkedService = ctx.services.get(linked.serviceId)
                /**
                 * `mode: 'inherit'` (the default) follows the LINKED service's own
                 * preview template; it is not an implicit `isolated`. A service
                 * whose policy is `staging`/`shared` must stay reused when another
                 * service links it, or a preview silently creates a copy of a
                 * resource that policy says to reuse.
                 */
                const inherited =
                    linked.mode === 'inherit'
                        ? linkedService?.preview?.backendResolution
                        : undefined
                const mode = inherited?.mode ?? linked.mode
                const database = databaseOf(
                    linked.database ??
                        (inherited && 'database' in inherited
                            ? inherited.database
                            : undefined)
                )
                const child: ResolvedPreviewNode = {
                    serviceId: linked.serviceId,
                    serviceName: linkedService?.name ?? linked.serviceId,
                    resolution: 'isolated',
                    depth: depth + 1,
                    path: `${path}/linked:${linked.serviceId}`,
                    teardown: 'preview',
                    reason: `Declared linked service (mode: ${mode})`,
                }
                if (linked.envVar) {
                    child.envVar = linked.envVar
                    child.consumerServiceId = serviceId
                }
                if (database) child.database = database

                switch (mode) {
                    case 'shared':
                        child.resolution = 'shared'
                        child.teardown = 'none'
                        child.targetServiceId =
                            (inherited && 'targetServiceId' in inherited
                                ? inherited.targetServiceId
                                : undefined) ?? linked.serviceId
                        if (inherited && 'targetEnvironment' in inherited) {
                            child.targetEnvironment =
                                inherited.targetEnvironment
                        }
                        child.reason = `Linked service reuses the long-lived instance of "${child.serviceName}"`
                        break
                    case 'staging':
                        child.resolution = 'staging'
                        child.teardown = 'none'
                        child.targetEnvironment = 'staging'
                        child.reason = `Linked service reuses "${child.serviceName}" in staging`
                        break
                    case 'isolated':
                        child.reason =
                            'Linked service created for this preview (mode: isolated)'
                        break
                    case 'ephemeral':
                        child.resolution = 'ephemeral'
                        child.teardown = 'run'
                        child.reason =
                            'Linked service created per run and destroyed with it'
                        break
                    case 'external': {
                        const url =
                            (inherited && 'url' in inherited
                                ? inherited.url
                                : undefined) ?? linked.externalUrl
                        child.resolution = 'external'
                        child.teardown = 'none'
                        child.externalUrl = url
                        const credentialRef =
                            (inherited && 'credentialRef' in inherited
                                ? inherited.credentialRef
                                : undefined) ?? linked.credentialRef
                        if (credentialRef) {
                            child.externalCredentialRef = credentialRef
                        }
                        child.reason = `Linked service is external (${url ?? 'url not set'})`
                        break
                    }
                    case 'mock':
                        child.resolution = 'mock'
                        child.teardown = 'none'
                        child.mockRef =
                            (inherited && 'mockRef' in inherited
                                ? inherited.mockRef
                                : undefined) ?? linked.mockRef
                        child.reason = 'Linked service replaced by mock'
                        break
                    case 'fixed': {
                        const fixedEnvironment =
                            (inherited && 'targetEnvironment' in inherited
                                ? inherited.targetEnvironment
                                : undefined) ?? linked.fixedEnvironment
                        child.resolution = 'fixed'
                        child.teardown = 'none'
                        if (fixedEnvironment) {
                            child.targetEnvironment = fixedEnvironment
                            child.reason = `Linked service pinned to ${fixedEnvironment}`
                        }
                        break
                    }
                    case 'derive': {
                        const derived =
                            ctx.input[
                                (inherited && 'fromInputKey' in inherited
                                    ? inherited.fromInputKey
                                    : '') as keyof TopologyResolveInput
                            ] ??
                            (inherited && 'fallbackEnvironment' in inherited
                                ? inherited.fallbackEnvironment
                                : undefined)
                        child.resolution = 'derive'
                        child.teardown = 'none'
                        if (derived !== undefined) {
                            child.targetEnvironment = String(derived)
                        }
                        break
                    }
                }
                emit(child)
            }
        }
    }

    const resolveDependency = (
        depId: string,
        inheritedResolution: NonNullable<
            TopologyServiceRecord['preview']
        >['backendResolution'],
        edge: TopologyDependencyEdge,
        depth: number,
        path: string,
        /** The service whose dependency this is: the consumer a link is injected into. */
        consumerId: string
    ): void => {
        const dep = ctx.services.get(depId)
        // A dependency may declare its own resolution; otherwise the consumer's applies.
        const resolution =
            dep?.preview?.backendResolution ?? inheritedResolution
        const childDepth = depth + 1
        const childPath = `${path}/${dep?.name ?? depId}`

        /** Recurse into the dep's own subtree, then pin the resolution on its root node. */
        const recurse = (
            kind: 'isolated' | 'ephemeral',
            teardown: 'preview' | 'run',
            reason: string,
            database?: ResolvedPreviewNode['database'],
            envVar?: string
        ): void => {
            const before = nodes.length
            resolveNode(depId, 'linked-preview', childDepth, childPath)
            const emitted = nodes[before]
            if (!emitted) return
            emitted.resolution = kind
            emitted.teardown = teardown
            if (database) emitted.database = database
            if (envVar) {
                emitted.envVar = envVar
                emitted.consumerServiceId = consumerId
            }
            emitted.reason = `${reason} (${edge.isRequired ? 'required' : 'optional'} dep)`
        }

        /**
         * PROJ-164: an edge that declares a non-default policy decides this hop.
         * `shared` is the stored default, so it cannot be distinguished from an
         * unset edge and falls through to the dependency's own template.
         */
        const edgeConfig = edge.targetConfig
        if (edgeConfig && edgeConfig.mode !== 'shared') {
            const database = databaseOfSeed(edgeConfig.seed)
            const envVar = Object.keys(edgeConfig.link)[0]
            const name = dep?.name ?? depId
            switch (edgeConfig.mode) {
                case 'staging':
                    emit({
                        serviceId: depId,
                        serviceName: name,
                        resolution: 'staging',
                        targetEnvironment: edgeConfig.environment ?? 'staging',
                        ...(envVar
                            ? { envVar, consumerServiceId: consumerId }
                            : {}),
                        ...(database ? { database } : {}),
                        teardown: 'none',
                        depth: childDepth,
                        path: childPath,
                        reason: `Edge reuses "${name}" in ${edgeConfig.environment ?? 'staging'} — no new instance`,
                    })
                    return
                case 'external': {
                    const backend = dep?.preview?.backendResolution
                    emit({
                        serviceId: depId,
                        serviceName: name,
                        resolution: 'external',
                        ...(backend?.mode === 'external'
                            ? { externalUrl: backend.url }
                            : {}),
                        ...(backend?.mode === 'external' &&
                        backend.credentialRef
                            ? { externalCredentialRef: backend.credentialRef }
                            : {}),
                        ...(envVar
                            ? { envVar, consumerServiceId: consumerId }
                            : {}),
                        teardown: 'none',
                        depth: childDepth,
                        path: childPath,
                        reason: `Edge links "${name}" outside the platform — nothing is created`,
                    })
                    return
                }
                case 'ephemeral':
                    recurse(
                        'ephemeral',
                        'run',
                        `Edge creates "${name}" per run and destroys it with the run`,
                        database,
                        envVar
                    )
                    return
                case 'isolated':
                    recurse(
                        'isolated',
                        'preview',
                        `Edge creates "${name}" for this preview`,
                        database,
                        envVar
                    )
                    return
            }
        }

        // Default: isolated per preview (recurse into the dep's own subtree).
        if (!resolution || resolution.mode === 'linked-preview') {
            recurse(
                'isolated',
                'preview',
                `Created for this preview: "${dep?.name ?? depId}"`
            )
            return
        }

        switch (resolution.mode) {
            case 'shared':
                emit({
                    serviceId: resolution.targetServiceId ?? depId,
                    serviceName: dep?.name ?? depId,
                    resolution: 'shared',
                    targetServiceId: resolution.targetServiceId ?? depId,
                    targetEnvironment: resolution.targetEnvironment,
                    teardown: 'none',
                    depth: childDepth,
                    path: childPath,
                    reason: `Reuse the long-lived instance of "${dep?.name ?? depId}" — no new instance`,
                })
                return

            case 'staging':
                emit({
                    serviceId: depId,
                    serviceName: dep?.name ?? depId,
                    resolution: 'staging',
                    targetEnvironment: 'staging',
                    database: databaseOf(resolution.database),
                    teardown: 'none',
                    depth: childDepth,
                    path: childPath,
                    reason: `Reuse staging "${dep?.name ?? depId}" — no new instance`,
                })
                return

            case 'isolated':
                recurse(
                    'isolated',
                    'preview',
                    `Created for this preview: "${dep?.name ?? depId}"`,
                    databaseOf(resolution.database)
                )
                return

            case 'ephemeral':
                recurse(
                    'ephemeral',
                    'run',
                    `Created per run and destroyed with it: "${dep?.name ?? depId}"`,
                    databaseOf(resolution.database)
                )
                return

            case 'external':
                emit({
                    serviceId: depId,
                    serviceName: dep?.name ?? depId,
                    resolution: 'external',
                    externalUrl: resolution.url,
                    externalCredentialRef: resolution.credentialRef,
                    teardown: 'none',
                    depth: childDepth,
                    path: childPath,
                    reason: `External link "${dep?.name ?? depId}" (${resolution.url})`,
                })
                return

            case 'fixed':
                emit({
                    serviceId: depId,
                    serviceName: dep?.name ?? depId,
                    resolution: 'fixed',
                    targetEnvironment: resolution.targetEnvironment,
                    teardown: 'none',
                    depth: childDepth,
                    path: childPath,
                    reason: `Reuse ${resolution.targetEnvironment} "${dep?.name ?? depId}" — no new instance`,
                })
                return

            default:
                break
        }

        // Derive: environment from input key w/ fallback — recursion stops.
        if (resolution.mode === 'derive') {
            const derived =
                ctx.input[
                    resolution.fromInputKey as keyof TopologyResolveInput
                ] ?? resolution.fallbackEnvironment
            emit({
                serviceId: depId,
                serviceName: dep?.name ?? depId,
                resolution: 'derive',
                targetEnvironment: String(derived),
                depth: childDepth,
                path: childPath,
                reason: `Environment derived from input key "${resolution.fromInputKey}" → ${String(derived)}`,
            })
            return
        }

        // Mock: replace the dep with a mock implementing the same contract.
        if (resolution.mode === 'mock') {
            const mock = ctx.services.get(resolution.mockRef)
            const depContract = dep?.implementsContract?.contractRef
            const mockContract = mock?.implementsContract?.contractRef
            const validated = Boolean(
                depContract && mockContract && depContract === mockContract
            )

            let reason: string
            if (!mock) {
                reason = `Mock "${resolution.mockRef}" not found`
            } else if (!depContract) {
                reason = `Mock swap skipped — "${dep?.name}" declares no contract`
            } else if (mockContract === depContract) {
                reason = `DI swap valid: "${mock.name}" implements ${mockContract} (same as "${dep.name}")`
            } else {
                reason = `CONTRACT MISMATCH: "${mock.name}" implements ${mockContract ?? 'none'}, "${dep.name}" needs ${depContract}`
            }

            emit({
                serviceId: resolution.mockRef,
                serviceName: mock?.name ?? resolution.mockRef,
                resolution: 'mock',
                mockRef: resolution.mockRef,
                mockValidated: validated,
                contractRef: depContract ?? undefined,
                teardown: 'none',
                depth: childDepth,
                path: childPath,
                reason,
            })
            return
        }

        // Unreachable — discriminated union exhaustiveness.
        resolveNode(depId, 'linked-preview', childDepth, childPath)
    }

    resolveNode(rootId, 'root', 0, 'root')

    return { nodes, contracts }
}

/** Flatten the declared DB strategy into the flat shape the read-model node carries. */
function databaseOf(
    strategy: PreviewDatabaseStrategy | undefined
): ResolvedPreviewNode['database'] {
    if (!strategy) return undefined
    if (strategy.mode !== 'seeded') return { mode: strategy.mode }
    return {
        mode: 'seeded',
        seedKind: strategy.seed.kind,
        ...(strategy.seed.kind === 'backup' && strategy.seed.backupId
            ? { backupId: strategy.seed.backupId }
            : {}),
    }
}

/** An edge's `seed` names the data a created database starts from. */
function databaseOfSeed(
    seed: ServiceDependencyTargetConfig['seed']
): ResolvedPreviewNode['database'] {
    if (seed === 'none') return undefined
    return {
        mode: 'seeded',
        seedKind: seed === 'schema' ? 'schema' : 'backup',
    }
}
