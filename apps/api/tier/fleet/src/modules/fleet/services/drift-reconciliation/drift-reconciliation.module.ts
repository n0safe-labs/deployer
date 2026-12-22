import { createModuleContext, EffectHost } from '@deployer/nest-effect'
import type { EffectHostShape } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { GlobalDatabaseService } from '@deployer/shared/core/modules/database/services/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { ServiceClient } from '@deployer/shared/server'

import { SystemActorClients } from '@/core/ports/system-actor-clients.port'

import { NodeEventPort } from '../../../cluster/cluster.ports'
import { FleetDatabasePort } from '../../repositories/fleet.repository'

import { DriftReconcileScheduler } from './drift-reconcile.scheduler'
import { DriftReconcileService } from './drift-reconcile.service'
import { DriftReconciliationController } from './drift-reconciliation.controller'
import {
    DriftActualStatePort,
    DriftReconcileTriggerPort,
} from './drift-reconciliation.ports'
import { DriftReconciliationRepository } from './drift-reconciliation.repository'

/**
 * I05 F3 — actual-state drift detection + auto-reconcile.
 *
 * Self-contained Nest module under the feature's owned folder. Provides the
 * fleet-owned repository, the Docker labeled actual-state adapter, the runtime
 * system-actor reconcile trigger, the persisted service and the leased
 * scheduler. `ServiceClient` is the app-global client imported in the root
 * module (`ServiceClientModule.forRoot()`); `EventsModule` supplies the
 * `LocalEventOutboxDispatcherService` behind `NodeEventPort` for audit events.
 */
export class DriftReconciliationModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule, CoreDockerModule, EventsModule],
        controllers: [DriftReconciliationController],
        providers: [
            { provide: FleetDatabasePort, useExisting: GlobalDatabaseService },
            {
                provide: NodeEventPort,
                useExisting: LocalEventOutboxDispatcherService,
            },
            { provide: SystemActorClients, useExisting: ServiceClient },
            {
                provide: DriftReconciliationRepository,
                useClass: DriftReconciliationRepository.live,
            },
            {
                provide: DriftActualStatePort,
                useClass: DriftActualStatePort.live,
            },
            {
                provide: DriftReconcileTriggerPort,
                useClass: DriftReconcileTriggerPort.live,
            },
            {
                provide: DriftReconcileService,
                useClass: DriftReconcileService.live,
            },
            {
                provide: DriftReconcileScheduler,
                useFactory: (host: EffectHostShape) =>
                    new DriftReconcileScheduler.live(host),
                inject: [EffectHost],
            },
        ],
        exports: [DriftReconcileService],
    },
    DriftReconciliationRepository,
    DriftReconcileService,
    DriftActualStatePort,
    DriftReconcileTriggerPort,
    FleetDatabasePort,
    DatabasePort,
    NodeEventPort,
    SystemActorClients
) {}
