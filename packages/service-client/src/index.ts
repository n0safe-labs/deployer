/**
 * @deployer/service-client — typed service clients for a split platform.
 *
 * Once the API is several services, every caller writes the same three lines: pick a transport,
 * build a link from a contract, remember where the service lives. This package makes it one
 * declaration:
 *
 * ```ts
 * export class IdentityClient extends BaseClient<typeof identityContract> {
 *   constructor(binder: ServiceClientBinder) {
 *     super(binder, { service: "identity", contract: identityContract });
 *   }
 * }
 * ```
 *
 * after which every procedure is an Effect callable at the root (`yield* identity.findById(...)`) as well as by its
 * namespaced path (`yield* identity.raw.user.findById(...)`). The contract is stated once; routing, flattening and
 * transport are derived from it. Procedure calls are lazy `Effect`s, interrupted with their fiber.
 *
 * Framework-free. The environment facts (where a service answers, which credentials to attach) are
 * supplied by the app through `ServiceClientOptions`; the app's own Nest module mounts the
 * registry.
 */
export { BaseClient } from './client/base-client/base-client'
export {
    collectContractLeaves,
    isProcedure,
    resolveAtPath,
    type ContractLeaf,
} from './client/contract-leaves/contract-leaves'
export type {
    EffectServiceClient,
    FlatLeaves,
    ServiceClient,
    ServiceClientBinder,
} from './client/types'
export { ServiceTimeout, ServiceUnreachable } from './errors'
export {
    ServiceClientRegistry,
    type ServiceClientOptions,
    type ServiceLinkFactory,
    type ServiceOriginResolver,
    type ServiceRequestHeaderProvider,
} from './registry/service-client.registry'
export {
    callService,
    DEFAULT_SERVICE_RETRIES,
    DEFAULT_SERVICE_TIMEOUT_MS,
    makeServiceFetch,
} from './transport/service-fetch'
export {
    DEFAULT_CIRCUIT_COOLDOWN_MS,
    DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
    SourceCircuit,
    type SourceCircuitDecision,
    type SourceCircuitOptions,
} from './transport/service-circuit'
export { reviveDates } from './transport/revive-dates'
export { withServiceDeadline } from './transport/service-deadline'
export type { ServiceFetchOptions } from './transport/service-fetch'
