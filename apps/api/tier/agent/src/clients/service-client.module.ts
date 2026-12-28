import { createGlobalModule } from '@deployer/nest-effect'
import {
    ServiceClientModule,
    ServiceClientRegistry,
} from '@deployer/shared/server'

import { DatabaseClient } from './database.client'
import { FleetClient } from './fleet.client'
import { HealthClient } from './health.client'
import { IdentityClient } from './identity.client'
import { ProjectClient } from './project.client'
import { RuntimeClient } from './runtime.client'
import { agentServiceClientOptions } from './service-client-options'
import { AgentClients, type AgentClientsShape } from './service-clients'

/**
 * Every typed service client, provided once for the whole application.
 *
 * Global because the clients are transport seams, not domain state: the domain
 * modules yield `AgentClients` without importing this module, and the root
 * imports it once. The registry is the canonical shared `ServiceClientModule`
 * configured with the Agent API's origin/header options.
 */
export const AgentServiceClientModule = createGlobalModule(
    {
        imports: [ServiceClientModule.forRoot(agentServiceClientOptions)],
        providers: [
            {
                provide: ProjectClient,
                useFactory: (registry: ServiceClientRegistry) =>
                    new ProjectClient(registry),
                inject: [ServiceClientRegistry],
            },
            {
                provide: RuntimeClient,
                useFactory: (registry: ServiceClientRegistry) =>
                    new RuntimeClient(registry),
                inject: [ServiceClientRegistry],
            },
            {
                provide: DatabaseClient,
                useFactory: (registry: ServiceClientRegistry) =>
                    new DatabaseClient(registry),
                inject: [ServiceClientRegistry],
            },
            {
                provide: FleetClient,
                useFactory: (registry: ServiceClientRegistry) =>
                    new FleetClient(registry),
                inject: [ServiceClientRegistry],
            },
            {
                provide: HealthClient,
                useFactory: (registry: ServiceClientRegistry) =>
                    new HealthClient(registry),
                inject: [ServiceClientRegistry],
            },
            {
                provide: IdentityClient,
                useFactory: (registry: ServiceClientRegistry) =>
                    new IdentityClient(registry),
                inject: [ServiceClientRegistry],
            },
            {
                provide: AgentClients,
                useFactory: (
                    project: ProjectClient,
                    runtime: RuntimeClient,
                    database: DatabaseClient,
                    fleet: FleetClient,
                    health: HealthClient,
                    identity: IdentityClient
                ): AgentClientsShape => ({
                    project,
                    runtime,
                    database,
                    fleet,
                    health,
                    identity,
                }),
                inject: [
                    ProjectClient,
                    RuntimeClient,
                    DatabaseClient,
                    FleetClient,
                    HealthClient,
                    IdentityClient,
                ],
            },
        ],
        exports: [
            ProjectClient,
            RuntimeClient,
            DatabaseClient,
            FleetClient,
            HealthClient,
            IdentityClient,
            AgentClients,
        ],
    },
    AgentClients
)
