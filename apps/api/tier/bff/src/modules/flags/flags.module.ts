import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FeatureFlagController } from './controllers/feature-flag.controller'
import { FeatureFlagRepository } from './repositories/feature-flag.repository'
import { FeatureFlagService } from './services/feature-flag.service'

/**
 * Feature flags — `/settings/flags`.
 *
 * ── WHY THE BFF OWNS THESE ROWS ─────────────────────────────────────────────
 * A flag is platform configuration an operator edits from the console, not a
 * domain fact owned by project/runtime. The BFF is the only writer; the SDK in
 * `@deployer/nest-schema` evaluates the same rows without a database.
 *
 * The module declares `DatabasePort` as its extra context because every
 * repository method yields it; it is `@Global()`'s database module, so it is
 * never imported here.
 */
export class FlagsModule extends createModuleContext(
    {
        controllers: [FeatureFlagController],
        providers: [
            {
                provide: FeatureFlagRepository,
                useClass: FeatureFlagRepository.live,
            },
            {
                provide: FeatureFlagService,
                useClass: FeatureFlagService.live,
            },
        ],
        exports: [FeatureFlagRepository, FeatureFlagService],
    },
    DatabasePort
) {}
