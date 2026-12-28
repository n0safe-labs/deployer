import { Effect } from 'effect'

import { nodeDoorFromEnv } from '@deployer/mesh-client'
import { createModuleContext } from '@deployer/nest-effect'
import * as fleetSchema from '@deployer/schema/service/fleet'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    identityInternalReadsContract,
    projectInternalReadsContract,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'
import { storedSecretsReportForSchema } from '@deployer/shared/core/modules/secrets/stored-secrets'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { SystemActorClients } from '@/core/ports/system-actor-clients.port'

import { SecretInventoryController } from './secret-inventory.controller'
import { SecretInventory } from './secret-inventory.service'
import {
    SecretsDoor,
    StoredSecretsPort,
    type SecretsDoorShape,
    type StoredSecretsShape,
} from './secrets.ports'
import { StepUpGateway } from './step-up.gateway'

export class SecretsModule extends createModuleContext(
    {
        imports: [EnvModule],
        controllers: [SecretInventoryController],
        providers: [
            {
                provide: SecretsDoor,
                // Looked up on each call, like every door: the agent can start after this service.
                useFactory: (env: EnvService): SecretsDoorShape => ({
                    fleetSecrets: () =>
                        Effect.promise(() =>
                            nodeDoorFromEnv(env).fleetSecrets()
                        ),
                    rotate: () =>
                        Effect.promise(() =>
                            nodeDoorFromEnv(env).rotatePlatformSecret()
                        ),
                    retire: (generation) =>
                        Effect.promise(() =>
                            nodeDoorFromEnv(env).retirePlatformSecret(
                                generation
                            )
                        ),
                }),
                inject: [EnvService],
            },
            {
                provide: StoredSecretsPort,
                // Counts only: fleet scans the encrypted columns it owns, and each peer service scans its own
                // through its internal read contract. BFF-owned `chatops_connections` is not reachable through
                // the service client catalogue, so it remains a residual exception to this report.
                useFactory: (
                    database: DatabaseShape,
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ): StoredSecretsShape => {
                    const peer = new PeerReads(services, secrets, 'svc-fleet')
                    return {
                        report: () =>
                            Effect.gen(function* () {
                                const own = yield* storedSecretsReportForSchema(
                                    database,
                                    fleetSchema
                                )
                                const project = yield* peer.call(
                                    'project',
                                    projectInternalReadsContract,
                                    (client) =>
                                        client.encryptedColumnKeyCounts({})
                                )
                                const runtime = yield* peer.call(
                                    'runtime',
                                    runtimeInternalReadsContract,
                                    (client) =>
                                        client.encryptedColumnKeyCounts({})
                                )
                                const identity = yield* peer.call(
                                    'identity',
                                    identityInternalReadsContract,
                                    (client) =>
                                        client.encryptedColumnKeyCounts({})
                                )
                                const reports = [
                                    own,
                                    project,
                                    runtime,
                                    identity,
                                ]
                                const columns = reports.flatMap((report) =>
                                    report.columns.map((column) => ({
                                        table: column.table,
                                        column: column.column,
                                        byKey: { ...column.byKey },
                                    }))
                                )
                                const totals: Record<string, number> = {}
                                for (const report of reports) {
                                    for (const [key, count] of Object.entries(
                                        report.totals
                                    )) {
                                        totals[key] =
                                            (totals[key] ?? 0) + count
                                    }
                                }
                                return { columns, totals }
                            }),
                    }
                },
                inject: [DatabasePort, ServiceClients, PlatformSecret],
            },
            { provide: SecretInventory, useClass: SecretInventory.live },
            { provide: StepUpGateway, useClass: StepUpGateway.live },
            // The clients that call a sibling service as the system: the app's `ServiceClients`, seen through this port.
            { provide: SystemActorClients, useExisting: ServiceClients },
        ],
    },
    SecretsDoor,
    StoredSecretsPort,
    SecretInventory,
    StepUpGateway,
    SystemActorClients
) {}
