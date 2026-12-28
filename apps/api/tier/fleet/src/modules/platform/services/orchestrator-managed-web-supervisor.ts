import { Effect } from 'effect'

import {
    orchestratorContract,
    type ManagedWebSupervisorState,
} from '@deployer/orchestrator-contracts'
import type { ServiceClientRegistry } from '@deployer/shared/server'

import type { ManagedWebSupervisorShape } from '../platform.ports'

/**
 * The fleet-side adapter over the orchestrator's managed-web supervisor RPC.
 *
 * Fleet still owns the console state, the custom origin and the tunnel; the
 * ORCHESTRATOR owns the supervisor. Keeping the adapter here means the fleet
 * service never imports the supervisor framework or registers a second
 * supervisor host.
 */
export class OrchestratorManagedWebSupervisor implements ManagedWebSupervisorShape {
    constructor(private readonly clients: ServiceClientRegistry) {}

    private client() {
        return this.clients.bindEffect(
            'orchestrator',
            orchestratorContract
        )
    }

    state(): Effect.Effect<ManagedWebSupervisorState, unknown> {
        return this.client().managedWebSupervisor({})
    }

    converge(): Effect.Effect<ManagedWebSupervisorState, unknown> {
        return this.client().managedWebSupervisorConverge({})
    }
}
