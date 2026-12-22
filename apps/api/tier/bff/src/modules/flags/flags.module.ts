import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { FeatureFlagController } from './controllers/feature-flag.controller'
import { FeatureFlagScheduleRepository } from './repositories/feature-flag-schedule.repository'
import { FeatureFlagRepository } from './repositories/feature-flag.repository'
import { FeatureFlagScheduleScheduler } from './services/feature-flag-schedule-scheduler.service'
import { FeatureFlagScheduleService } from './services/feature-flag-schedule.service'
import { FeatureFlagService } from './services/feature-flag.service'

/**
 * Feature flags — `/settings/flags`.
 *
 * ── WHY THE BFF OWNS THESE ROWS ─────────────────────────────────────────────
 * A flag is platform configuration an operator edits from the console, not a
 * domain fact owned by project/runtime. The BFF is the only writer; the SDK in
 * `@deployer/schema` evaluates the same rows without a database.
 *
 * The module declares `DatabasePort` as its extra context because every
 * repository method yields it; it is `@Global()`'s database module, so it is
 * never imported here. The schedule scheduler is a lifecycle provider: each
 * replica ticks, and the row lock + conditional status transition make the
 * due apply idempotent. PlatformAuditModule supplies the quiet audit writer
 * for background due outcomes.
 */
export class FlagsModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [FeatureFlagController],
        providers: [
            {
                provide: FeatureFlagRepository,
                useClass: FeatureFlagRepository.live,
            },
            {
                provide: FeatureFlagScheduleRepository,
                useClass: FeatureFlagScheduleRepository.live,
            },
            {
                provide: FeatureFlagService,
                useClass: FeatureFlagService.live,
            },
            {
                provide: FeatureFlagScheduleService,
                useClass: FeatureFlagScheduleService.live,
            },
            {
                provide: FeatureFlagScheduleScheduler,
                useClass: FeatureFlagScheduleScheduler.live,
            },
            serviceLifecycle(FeatureFlagScheduleScheduler),
        ],
        exports: [
            FeatureFlagRepository,
            FeatureFlagScheduleRepository,
            FeatureFlagService,
            FeatureFlagScheduleService,
        ],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
