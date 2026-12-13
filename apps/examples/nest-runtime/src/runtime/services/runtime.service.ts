import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import type {
    runtimeInfoSchema,
    runtimeServiceSchema,
    runtimeWhoamiSchema,
} from '@deployer/runtime-app-contracts'

import { RuntimeServiceNotFound } from '../runtime.errors'

import type { z } from 'zod/v4'

/**
 * The record types below are derived from the contract schemas, not
 * restated: a schema change moves these with it. The `z` import is type-only
 * (erased at runtime), so the example carries no zod runtime import in src.
 */
/** One resolvable service, exactly as the discovery contract declares it. */
export type RuntimeServiceRecord = z.infer<typeof runtimeServiceSchema>

/** The `meta.info` answer, exactly as the contract declares it. */
export type RuntimeInfo = z.infer<typeof runtimeInfoSchema>

/** The `meta.whoami` answer, exactly as the contract declares it. */
export type RuntimeWhoami = z.infer<typeof runtimeWhoamiSchema>

/**
 * The example's in-memory roster.
 *
 * `worker` mirrors the canonical fixture in `runtime-sdk.spec.ts`
 * (`http://worker:3000`, two replicas, not yet deployed), so this example
 * serves the same record the transport spec asserts. `api` follows the same
 * shape with a deployment attached.
 */
export const EXAMPLE_SERVICES: readonly RuntimeServiceRecord[] = [
    {
        name: 'api',
        endpoint: 'http://api:3000',
        healthy: true,
        replicas: 1,
        deploymentId: 'dep_example',
    },
    {
        name: 'worker',
        endpoint: 'http://worker:3000',
        healthy: true,
        replicas: 2,
        deploymentId: null,
    },
]

/**
 * The runtime example's surface: protocol handshake, caller identity and
 * service discovery over an in-memory roster. No method needs a collaborator,
 * so every `R` channel is empty and a handler that yields this tag requires
 * exactly this tag.
 */
export type RuntimeServiceShape = {
    readonly info: () => Effect.Effect<RuntimeInfo>
    readonly whoami: (
        workload: WorkloadPrincipal
    ) => Effect.Effect<RuntimeWhoami>
    readonly resolve: (
        name: string
    ) => Effect.Effect<RuntimeServiceRecord, RuntimeServiceNotFound>
    readonly list: () => Effect.Effect<{
        services: RuntimeServiceRecord[]
    }>
}

/**
 * Tag and implementation together, the health precedent: the tag is the
 * contract, `live` the one implementation, provided as
 * `{ provide: RuntimeService, useClass: RuntimeService.live }`.
 *
 * The roster is a constructor argument with a default because the module
 * wires the service with a no-arg `useClass`, while a spec can pass its own
 * roster to `new RuntimeService.live(…)`.
 */
export class RuntimeService extends Context.Service<
    RuntimeService,
    RuntimeServiceShape
>()('example/RuntimeService') {
    static readonly live = class RuntimeServiceImpl implements RuntimeServiceShape {
        constructor(
            private readonly services: readonly RuntimeServiceRecord[] = EXAMPLE_SERVICES
        ) {}

        info(): ReturnType<RuntimeServiceShape['info']> {
            return Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: ['identity', 'discovery'],
            })
        }

        whoami(
            workload: WorkloadPrincipal
        ): ReturnType<RuntimeServiceShape['whoami']> {
            return Effect.succeed({
                workloadId: workload.workloadId,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                projectId: workload.projectId,
                environment: workload.environment,
                node: workload.node,
                scopes: [...workload.scopes],
                protocolVersion: 1,
            })
        }

        resolve(name: string): ReturnType<RuntimeServiceShape['resolve']> {
            return Effect.gen({ self: this }, function* () {
                const record = this.services.find(
                    (service) => service.name === name
                )
                if (record === undefined) {
                    return yield* Effect.fail(new RuntimeServiceNotFound(name))
                }
                return record
            })
        }

        list(): ReturnType<RuntimeServiceShape['list']> {
            return Effect.succeed({ services: [...this.services] })
        }
    }
}
