import { Context, Effect } from 'effect'

import type { UsersDirectoryQuery } from '@deployer/bff-contracts'

import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { toUserListQuery } from './users-directory.translation'

class UsersDirectoryServiceImpl {
    list(query: UsersDirectoryQuery) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            return yield* reads.listUsers(toUserListQuery(query))
        })
    }
}

export type UsersDirectoryServiceShape = UsersDirectoryServiceImpl

export class UsersDirectoryService extends Context.Service<
    UsersDirectoryService,
    UsersDirectoryServiceShape
>()('bff/UsersDirectoryService') {
    static readonly live = UsersDirectoryServiceImpl
}
