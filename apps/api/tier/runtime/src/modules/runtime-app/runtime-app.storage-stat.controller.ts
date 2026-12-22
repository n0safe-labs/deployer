import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    domainAppStorageFreeSpaceContract,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppStorageStatService } from './runtime-app.storage-stat.service'

import type { RuntimeStorageFreeSpaceQueryInput } from '@deployer/runtime-app-contracts'

const STORAGE_READ_SCOPES = [
    'storage.read',
] as const satisfies readonly RuntimeScope[]

/**
 * Runtime-app storage free-space stat route (H03): own binding only, real
 * statfs values or honest unknown (never fabricated zero/healthy).
 */
@Controller()
export class RuntimeAppStorageStatController {
    @Implement(domainAppStorageFreeSpaceContract)
    freeSpace() {
        return procedure(domainAppStorageFreeSpaceContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    STORAGE_READ_SCOPES
                )
                const service = yield* RuntimeAppStorageStatService
                const builders = errors as unknown as G03ErrorBuilders
                const query = queryOf<Record<string, unknown>>(
                    input,
                    {}
                ) as RuntimeStorageFreeSpaceQueryInput
                return yield* service
                    .freeSpace(claims, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
