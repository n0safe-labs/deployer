import { Context, Effect } from 'effect'

import type { ServicesDirectoryQuery } from '@deployer/bff-contracts'

import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { toServiceListQuery } from './services-directory.translation'

/**
 * The services screen's read side.
 *
 * Translates the screen input, then reads through the typed project client.
 * No SQL and no service filter language in this layer.
 */
class ServicesDirectoryServiceImpl {
    list(query: ServicesDirectoryQuery) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            return yield* reads.listServices(toServiceListQuery(query))
        })
    }
}

export type ServicesDirectoryServiceShape = ServicesDirectoryServiceImpl

export class ServicesDirectoryService extends Context.Service<
    ServicesDirectoryService,
    ServicesDirectoryServiceShape
>()('bff/ServicesDirectoryService') {
    static readonly live = ServicesDirectoryServiceImpl
}
