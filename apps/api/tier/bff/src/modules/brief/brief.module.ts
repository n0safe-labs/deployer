import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { BriefController } from './controllers/brief.controller'
import { BriefRepository } from './repositories/brief.repository'
import { BriefService } from './services/brief.service'

/**
 * The operator brief (E05): the deltas since the caller's last visit.
 *
 * The mark and every section read live in the platform database
 * (`operator_brief_marks`, migration 0222, plus the shared `deployments`,
 * `project_activity_events` and `attention_items` tables the repository
 * reads directly), so the module declares `DatabasePort` as its extra
 * context like the saved-views module. `ScreenReadService` is declared for
 * the one enrichment it owns — resolving a member-add actor's display name
 * for its title — exactly as the activity module declares it. Registration
 * in `bff.module.ts` and the contract barrel land with the integration
 * snippet (see the E05 report).
 */
export class BriefModule extends createModuleContext(
    {
        controllers: [BriefController],
        providers: [
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: BriefRepository,
                useClass: BriefRepository.live,
            },
            { provide: BriefService, useClass: BriefService.live },
        ],
        exports: [BriefRepository, BriefService],
    },
    DatabasePort
) {}
