import { Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { SwarmCluster, type SwarmClusterShape } from '@deployer/swarm'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { SwarmClusterPort } from '@/modules/cluster/cluster.ports'
import { RegionLabelService } from '@/modules/cluster/services/region-label/region-label.service'

import { FleetDb } from '../../core/database/fleet-db'

import { CloudJoinPort } from './cloud.ports'
import { CloudController } from './controllers/cloud.controller'
import { CloudProviderApis } from './providers/cloud-provider-apis.service'
import { CloudAccountsStore } from './repositories/cloud-accounts.repository'
import { CloudServersStore } from './repositories/cloud-servers.repository'
import { CloudAccountsService } from './services/cloud-accounts/cloud-accounts.service'
import { CloudProvisioningService } from './services/cloud-provisioning/cloud-provisioning.service'

/**
 * Cloud provisioning: provider accounts, the options their APIs list, the servers this platform
 * created, and the cloud-init that joins a new node to the swarm.
 *
 * `CloudJoinPort` is the one crossing to the swarm: it reads the worker join token from the
 * manager's `swarmInspect` and answers with the manager addresses. The engine is provided to the
 * Effect inside the factory, so the provisioning service sees one plain result and no Docker
 * requirement of its own.
 */
export class CloudModule extends createModuleContext({
    imports: [CoreDockerModule, SwarmCoreModule],
    controllers: [CloudController],
    providers: [
        // The fleet service's database, under the Effect key its repositories yield.
        { provide: FleetDb, useExisting: DatabasePort },
        // `RegionLabelService` lives in the cluster module's service folder but reads
        // `CloudServersStore`; this module provides the store, so it owns the alias and the
        // service. The port is a plain alias for the swarm cluster the service yields.
        { provide: SwarmClusterPort, useExisting: SwarmCluster },
        { provide: RegionLabelService, useClass: RegionLabelService.live },
        { provide: CloudAccountsStore, useClass: CloudAccountsStore.live },
        { provide: CloudServersStore, useClass: CloudServersStore.live },
        { provide: CloudProviderApis, useClass: CloudProviderApis.live },
        {
            provide: CloudJoinPort,
            useFactory: (
                cluster: SwarmClusterShape,
                engine: DockerEngineShape
            ) => ({
                workerJoin: () =>
                    Effect.gen(function* () {
                        const tokens = yield* cluster.getJoinTokens()
                        if (tokens === null) return null
                        const managerAddresses =
                            yield* cluster.managerAddresses()
                        return {
                            workerToken: tokens.worker,
                            managerAddresses,
                        }
                    }).pipe(Effect.provideService(DockerEngine, engine)),
            }),
            inject: [SwarmCluster, DockerEngine],
        },
        {
            provide: CloudAccountsService,
            useClass: CloudAccountsService.live,
        },
        {
            provide: CloudProvisioningService,
            useClass: CloudProvisioningService.live,
        },
    ],
}) {}
