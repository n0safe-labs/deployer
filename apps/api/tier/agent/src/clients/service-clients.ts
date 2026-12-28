import { Context } from 'effect'

import type { DatabaseClient } from './database.client'
import type { FleetClient } from './fleet.client'
import type { HealthClient } from './health.client'
import type { IdentityClient } from './identity.client'
import type { ProjectClient } from './project.client'
import type { RuntimeClient } from './runtime.client'

export type AgentClientsShape = {
    readonly project: ProjectClient
    readonly runtime: RuntimeClient
    readonly database: DatabaseClient
    readonly fleet: FleetClient
    readonly health: HealthClient
    readonly identity: IdentityClient
}

/** Every typed service client the Agent API may call, as one Effect service. */
export class AgentClients extends Context.Service<
    AgentClients,
    AgentClientsShape
>()('agent/AgentClients') {}
