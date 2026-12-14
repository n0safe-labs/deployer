import { oc } from '@orpc/contract'

import {
    runtimeDiscoveryContract,
    runtimeLogsContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'

import type { ContractRouterClient } from '@orpc/contract'

/**
 * The SDK's one composition of the runtime contract.
 *
 * The node agent serves this router under `/api`, and every procedure already
 * carries its own `/v1/...` path, so neither this composition nor the client
 * adds a path segment. There is deliberately no second, hand-written list of
 * procedures: `RuntimeAppClient` below is derived from these contracts, which
 * makes a renamed or reshaped procedure a compile error in the SDK instead of
 * a runtime 404.
 */
export const runtimeAppContract = oc.router({
    meta: runtimeMetaContract,
    discovery: runtimeDiscoveryContract,
    logs: runtimeLogsContract,
})

export type RuntimeAppContract = typeof runtimeAppContract
/** The typed surface of the whole runtime router. */
export type RuntimeAppClient = ContractRouterClient<RuntimeAppContract>
