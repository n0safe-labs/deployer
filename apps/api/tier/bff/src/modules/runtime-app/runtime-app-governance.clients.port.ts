import { Context } from 'effect'

import type { ServiceClientRegistry } from '@/clients/service-registry'

/**
 * The runtime client registry as the one Effect key the governance proxy
 * yields. Bound with `useExisting: ServiceClientRegistry` in the module.
 */
export class RuntimeAppGovernanceClientsPort extends Context.Service<
    RuntimeAppGovernanceClientsPort,
    Pick<ServiceClientRegistry, 'effectFor'>
>()('bff/RuntimeAppGovernanceClientsPort') {}
