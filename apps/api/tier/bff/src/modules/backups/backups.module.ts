import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { bffServiceClientOptions } from '@/clients/service-client-options'

import { BackupsClientsPort } from './backups.clients.port'
import { BackupsController } from './controllers/backups.controller'
import { BackupRunRepository } from './repositories/backup-run.repository'
import { BackupScheduleRepository } from './repositories/backup-schedule.repository'
import { BackupScheduleService } from './services/backup-schedule/backup-schedule.service'
import { BackupsService } from './services/backups/backups.service'
import { PlatformBackupScheduler } from './services/platform-backup-scheduler/platform-backup-scheduler.service'

/**
 * Platform database backups — `/backups`.
 *
 * The runtime owns the Postgres dump and restore; this module owns the screen's
 * read/write composition, the stored schedule and the BFF's attempt ledger.
 *
 * ── WHY THE SCHEDULER HAS NO API LOOP ───────────────────────────────────────
 * The standalone platform worker owns the periodic tick (`platform.backups.tick`);
 * the API process registers no background loop. The row's lease still decides
 * which worker's tick actually backs up.
 *
 * ── WHY THE CLIENTS PORT HAS ITS OWN REGISTRY ───────────────────────────────
 * A dump is not a read: `pg_dump` on even a small database can exceed the
 * registry's 15 s default, and cancelling it leaves a half-written archive.
 * Give this screen its own registry with a deadline long enough for the
 * runtime's synchronous dump/restore (and for a scheduled drill).
 */
export class BackupsModule extends createModuleContext(
    {
        controllers: [BackupsController],
        providers: [
            {
                provide: BackupsClientsPort,
                useFactory: () =>
                    new ServiceClientRegistry({
                        ...bffServiceClientOptions,
                        timeoutMs: 120_000,
                    }),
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
                provide: PlatformBackupScheduler,
                useClass: PlatformBackupScheduler.live,
            },
            { provide: BackupsService, useClass: BackupsService.live },
        ],
        exports: [
            PlatformBackupScheduler,
            BackupScheduleRepository,
            BackupRunRepository,
            BackupsClientsPort,
            BackupScheduleService,
            BackupsService,
        ],
    },
    BackupsService,
    ServiceClients,
    PlatformSecret
) {}
