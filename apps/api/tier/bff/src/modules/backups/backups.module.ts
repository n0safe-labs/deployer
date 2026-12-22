import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { BackupDestinationRepository } from './backup-destinations.port'
import { BackupsClientsPort } from './backups.clients.port'
import { BackupDestinationsController } from './controllers/backup-destinations.controller'
import { BackupsController } from './controllers/backups.controller'
import { BackupDestinationRepositoryImpl } from './repositories/backup-destination.repository'
import { BackupRunRepository } from './repositories/backup-run.repository'
import { BackupScheduleRepository } from './repositories/backup-schedule.repository'
import { BackupScheduleService } from './services/backup-schedule/backup-schedule.service'
import { BackupDestinationsService } from './services/backup-destinations/backup-destinations.service'
import { BackupsService } from './services/backups/backups.service'
import { PlatformBackupScheduler } from './services/platform-backup-scheduler/platform-backup-scheduler.service'

/**
 * Platform database backups — `/backups`.
 *
 * The runtime owns the Postgres dump and restore; this module owns the screen's
 * read/write composition, the stored schedule and the BFF's attempt ledger.
 *
 * ── WHY THE SCHEDULER IS A LIFECYCLE PROVIDER ───────────────────────────────
 * Every replica runs the loop; the row's lease decides which replica's tick
 * actually backs up. `serviceLifecycle` forks `run` after init and interrupts
 * it before shutdown, so a tick in flight is interrupted rather than orphaned.
 *
 * ── WHY THE CLIENTS PORT HAS ITS OWN REGISTRY ───────────────────────────────
 * A dump is not a read: `pg_dump` on even a small database can exceed the
 * registry's 15 s default, and cancelling it leaves a half-written archive.
 * Give this screen its own registry with a deadline long enough for the
 * runtime's synchronous dump/restore (and for a scheduled drill).
 */
export class BackupsModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [BackupsController, BackupDestinationsController],
        providers: [
            {
                provide: BackupsClientsPort,
                useFactory: () =>
                    new ServiceClientRegistry({ timeoutMs: 120_000 }),
            },
            {
                provide: BackupDestinationRepository,
                useClass: BackupDestinationRepositoryImpl,
            },
            {
                provide: BackupScheduleRepository,
                useClass: BackupScheduleRepository.live,
            },
            {
                provide: BackupRunRepository,
                useClass: BackupRunRepository.live,
            },
            {
                provide: BackupScheduleService,
                useClass: BackupScheduleService.live,
            },
            {
                provide: BackupDestinationsService,
                useClass: BackupDestinationsService.live,
            },
            {
                provide: PlatformBackupScheduler,
                useClass: PlatformBackupScheduler.live,
            },
            serviceLifecycle(PlatformBackupScheduler),
            { provide: BackupsService, useClass: BackupsService.live },
        ],
    },
    BackupsService,
    BackupDestinationsService,
    BackupScheduleRepository,
    BackupDestinationRepository,
    PlatformAuditRepository,
    PlatformAuditService,
    DatabasePort
) {}
