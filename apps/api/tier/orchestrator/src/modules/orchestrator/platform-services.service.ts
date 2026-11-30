import { Context, Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import type {
    OrchestratorServices,
    PlatformService,
} from '@deployer/orchestrator-contracts'
import type { RuntimeMode } from '@deployer/orchestrator'
import { EnvService } from '@deployer/shared/config/env/env.module'

import {
    belongsTo,
    buildPlatformServices,
    platformCatalog,
    readInspect,
    replicaCounts,
    type EngineContainer,
    type EngineInspect,
    type Replicas,
} from './platform-services.mapper'

export type PlatformServicesShape = {
    readonly read: (
        mode: RuntimeMode
    ) => Effect.Effect<OrchestratorServices>
}

type NotChecked = OrchestratorServices['notChecked'][number]

/**
 * The platform's own services, as the orchestrator owns them: what it provisions (the catalog), joined with what the
 * engine it mounts reports.
 *
 * ── WHY A SOURCE THAT FAILS IS `notChecked` AND NOT EMPTY ───────────────────
 * The catalog is always answered, so a screen can name every service even when the engine is down. A service with no
 * processes and `engine` in `notChecked` is UNKNOWN; only a service with no processes and an engine that answered is
 * stopped.
 *
 * ── WHY THIS NODE ONLY ──────────────────────────────────────────────────────
 * The engine socket is this node's, so `processes` are the replicas on this node. In a swarm the cluster-wide counts
 * (`desiredReplicas`, `runningReplicas`) come from the swarm service and task lists.
 */
class PlatformServicesServiceImpl {
    constructor(
        private readonly env: EnvService,
        private readonly docker: DockerEngineShape
    ) {}

    read(mode: RuntimeMode): Effect.Effect<OrchestratorServices> {
        const docker = this.docker
        const catalog = platformCatalog(
            this.env.get('DEPLOYER_PREFIX'),
            this.env.get('SETUP_API_PORT')
        )

        return Effect.gen(function* () {
            const notChecked: NotChecked[] = []

            // ── THE CONTAINERS OF THIS NODE ─────────────────────────────
            const containers = yield* Effect.match(
                docker.containers.list({ all: true }),
                {
                    onFailure: () => null,
                    onSuccess: (list): EngineContainer[] => list,
                }
            )
            if (containers === null) notChecked.push('engine')

            // Health, restart count and start time are not in the list: inspect only the containers that matter.
            const inspects = new Map<string, EngineInspect>()
            if (containers !== null) {
                const owned = containers.filter((c) =>
                    catalog.some((entry) => belongsTo(c, entry.engineName))
                )
                yield* Effect.forEach(
                    owned,
                    (c) =>
                        Effect.match(docker.containers.inspect(c.Id), {
                            // Without an inspect the process keeps what the list said; the unknown fields stay null.
                            onFailure: () => undefined,
                            onSuccess: (info) => {
                                inspects.set(c.Id, readInspect(info))
                            },
                        }),
                    { concurrency: 8 }
                )
            }

            // ── THE SWARM'S OWN COUNTS ──────────────────────────────────
            let replicas: Map<string, Replicas> | null = null
            if (mode === 'swarm') {
                replicas = yield* Effect.match(
                    Effect.all([
                        docker.swarmServices.list(),
                        docker.swarmServices.listAllTasks(),
                    ]),
                    {
                        onFailure: () => null,
                        onSuccess: ([services, tasks]) =>
                            replicaCounts(services, tasks),
                    }
                )
                if (replicas === null) notChecked.push('swarm')
            }

            const services: PlatformService[] = buildPlatformServices({
                catalog,
                containers,
                inspects,
                replicas,
            })

            return {
                mode,
                services,
                notChecked,
                generatedAt: new Date().toISOString(),
            }
        })
    }
}

/** The tag: what a module provides and a controller asks for. */
export class PlatformServicesService extends Context.Service<
    PlatformServicesService,
    PlatformServicesShape
>()('orchestrator/PlatformServicesService') {
    static readonly live = PlatformServicesServiceImpl
}
