import { Context, Effect } from 'effect'

import type { DeploymentsDirectoryQuery } from '@deployer/bff-contracts'

import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { toDeploymentListQuery } from './deployments-directory.translation'

class DeploymentsDirectoryServiceImpl {
    list(query: DeploymentsDirectoryQuery) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            return yield* reads.listDeployments(toDeploymentListQuery(query))
        })
    }
}

export type DeploymentsDirectoryServiceShape = DeploymentsDirectoryServiceImpl

export class DeploymentsDirectoryService extends Context.Service<
    DeploymentsDirectoryService,
    DeploymentsDirectoryServiceShape
>()('bff/DeploymentsDirectoryService') {
    static readonly live = DeploymentsDirectoryServiceImpl
}
