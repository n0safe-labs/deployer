import { buildInfra } from '@/domains/infra/core/build'
import type {
    InfraGraph,
    InfraSnapshot,
    SnapshotBinding,
    SnapshotDomain,
    SnapshotEnvironment,
    SnapshotTool,
} from '@/domains/infra/types'

import { TOOL_CATALOG } from './catalog'
import { EVERY_SERVICE } from './types'

import type { ProjectTopologyState } from './seed'

/** The real environment rows this graph reads; only id/name/kind are used. */
interface ProjectEnv {
    id: string
    name: string
    kind: SnapshotEnvironment['kind']
}

/**
 * The infrastructure graph of ONE project: its real environments and domains, and the services,
 * bindings and tools of the topology store. The platform, the providers and every other project
 * are left out, so the Network screen's map shows this project and nothing else.
 */

export interface ProjectGraphInput {
    projectId: string
    projectName: string
    baseDomain: string | null
    environments: readonly ProjectEnv[]
    domains: readonly { id: string; domain: string; verification: string }[]
    topology: ProjectTopologyState
}

export function buildProjectSnapshot(input: ProjectGraphInput): InfraSnapshot {
    const { topology } = input
    // A service runs in every stable environment; previews are a mode of a service, not environments.
    const environmentIds = input.environments.map((env) => env.id)

    const bindings: SnapshotBinding[] = []
    for (const binding of topology.bindings) {
        const consumers =
            binding.consumerId === EVERY_SERVICE
                ? topology.services.map((service) => service.serviceId)
                : [binding.consumerId]
        for (const consumerId of consumers) {
            if (consumerId === binding.providerId) continue
            bindings.push({
                id:
                    consumers.length > 1
                        ? `${binding.id}:${consumerId}`
                        : binding.id,
                consumerId,
                providerId: binding.providerId,
                alias: binding.alias,
                consumerEnvironmentId: binding.consumerEnvId ?? null,
                providerEnvironmentId: binding.providerEnvId ?? null,
            })
        }
    }

    const routed = new Set<string>()
    for (const router of topology.routers) {
        if (router.target.type === 'service')
            routed.add(router.target.serviceId)
        else {
            const lbId = router.target.lbId
            for (const target of topology.loadBalancers.find(
                (lb) => lb.id === lbId
            )?.targets ?? [])
                routed.add(target.serviceId)
        }
    }
    const production =
        input.environments.find((env) => env.kind === 'production') ??
        input.environments[0]
    const domains: SnapshotDomain[] = input.domains.map((domain) => ({
        id: domain.id,
        domain: domain.domain,
        environmentId: production?.id ?? null,
        verified: domain.verification === 'verified',
        targetServiceIds: [...routed],
        dnsProviderId: null,
        viaLoadBalancer: false,
    }))

    const catalog = [...TOOL_CATALOG, ...topology.customTools]
    const tools: SnapshotTool[] = topology.toolInstalls.map((install) => {
        const tool = catalog.find((entry) => entry.id === install.toolId)
        return {
            id: install.id,
            name: tool?.name ?? 'Tool',
            scope: tool?.scope ?? 'project',
            targetServiceIds: install.targets,
            enabled: install.enabled,
        }
    })

    return {
        organization: { id: 'org', name: 'Your workspace' },
        projects: [
            {
                id: input.projectId,
                name: input.projectName,
                baseDomain: input.baseDomain,
                environments: input.environments.map((env) => ({
                    id: env.id,
                    name: env.name,
                    kind: env.kind,
                })),
                domains,
                services: topology.services.map((service) => ({
                    id: service.serviceId,
                    name: service.name,
                    kind: service.kind,
                    port: service.ports[0]?.number ?? null,
                    active: service.replicas > 0,
                    replicas: service.replicas,
                    healthyReplicas: service.healthyReplicas,
                    environmentIds:
                        service.scope === 'global'
                            ? []
                            : service.environments.length > 0
                              ? service.environments.filter((id) =>
                                    input.environments.some(
                                        (env) => env.id === id
                                    )
                                )
                              : environmentIds,
                    scope: service.scope,
                    gitProviderId: null,
                    registryId: null,
                })),
                previews: [],
                bindings,
                tools,
                network: {
                    cidr: topology.network.cidr,
                    stance: topology.network.defaultStance,
                    mutualTls: topology.network.mutualTls,
                },
            },
        ],
        providers: [],
        externals: [],
        platform: [],
        events: [],
    }
}

export function buildProjectGraph(input: ProjectGraphInput): InfraGraph {
    return buildInfra(buildProjectSnapshot(input))
}
