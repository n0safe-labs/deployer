import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { SearchController } from './controllers/search.controller'
import { SearchRepository } from './repositories/search.repository'
import { SearchService } from './services/search.service'

/**
 * Global search — `GET /search`.
 *
 * ── WHY THE BFF READS THE STORES ITSELF ─────────────────────────────────────
 * No service tier exposes a cross-kind text search, and composing six
 * delegated list calls would either over-fetch pages or silently truncate
 * counts. The reads here are narrow (name-matched, visibility-scoped in SQL)
 * and the ranking is pure, so the module declares `DatabasePort` as its extra
 * context like the flags module does.
 */
export class SearchModule extends createModuleContext(
    {
        controllers: [SearchController],
        providers: [
            { provide: SearchRepository, useClass: SearchRepository.live },
            { provide: SearchService, useClass: SearchService.live },
        ],
        exports: [SearchRepository, SearchService],
    },
    DatabasePort
) {}
