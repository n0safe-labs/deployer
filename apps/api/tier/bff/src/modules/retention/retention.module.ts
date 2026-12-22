import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    RuntimeLogArchivePort,
    createRuntimeLogArchivePort,
} from './retention.archive'
import { RuntimeLogRetentionController } from './retention.controller'
import { RuntimeLogRetentionRepository } from './retention.repository'
import { RuntimeLogRetentionService } from './retention.service'
import { RuntimeLogRetentionWorker } from './retention.worker'

/**
 * Runtime-log retention — `/retention/runtime-logs`.
 *
 * Owns the tenant-scoped policies, run ledger, per-scope lease/checkpoint state
 * and enforcement worker over the global `runtime_logs` table. The archive sink
 * is a port; its live adapter writes JSONL files only when
 * `RUNTIME_LOG_ARCHIVE_DIR` is configured, and otherwise reports unavailable so
 * archive-required enforcement refuses with a typed dependency error.
 *
 * The worker runs with service lifecycle and claims per-scope leases before
 * deleting; no client polling is involved.
 */
export class RuntimeLogRetentionModule extends createModuleContext(
    {
        controllers: [RuntimeLogRetentionController],
        providers: [
            {
                provide: RuntimeLogRetentionRepository,
                useClass: RuntimeLogRetentionRepository.live,
            },
            {
                provide: RuntimeLogArchivePort,
                useFactory: () => createRuntimeLogArchivePort(),
            },
            {
                provide: RuntimeLogRetentionService,
                useClass: RuntimeLogRetentionService.live,
            },
            {
                provide: RuntimeLogRetentionWorker,
                useClass: RuntimeLogRetentionWorker.live,
            },
            serviceLifecycle(RuntimeLogRetentionWorker),
        ],
        exports: [
            RuntimeLogRetentionRepository,
            RuntimeLogRetentionService,
            RuntimeLogRetentionWorker,
        ],
    },
    DatabasePort
) {}
