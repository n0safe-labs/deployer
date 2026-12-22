import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type {
    RuntimeScope,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    domainAppNetworkHostnameAddContract,
    domainAppNetworkHostnameRemoveContract,
    domainAppNetworkHostnameVerifyContract,
    domainAppNetworkUrlsListContract,
    type RuntimeAppHostnameAddInput,
} from '@deployer/runtime-app-contracts/modules/network/index'

import type { RuntimeAppAuthErrorBuilders } from './runtime-app.auth'
import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppNetworkService } from './runtime-app.network.service'

const NETWORK_READ_SCOPES = [
    'network.read',
] as const satisfies readonly RuntimeScope[]
const NETWORK_MANAGE_SCOPES = [
    'network.manage',
] as const satisfies readonly RuntimeScope[]

/**
 * Runtime-domain H04 F2 routes: own app URLs/TLS/route read model and
 * workload-owned hostname request/verification/removal. Route refusals are
 * persisted; the controller never claims a route was applied.
 */
@Controller()
export class RuntimeAppNetworkController {
    @Implement(domainAppNetworkUrlsListContract)
    networkUrlsList() {
        return procedure(domainAppNetworkUrlsListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    NETWORK_READ_SCOPES
                )
                const service = yield* RuntimeAppNetworkService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .listUrls(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppNetworkHostnameAddContract)
    networkHostnameAdd() {
        return procedure(domainAppNetworkHostnameAddContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    NETWORK_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppNetworkService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .addHostname(
                        claims,
                        bodyOf(input) as RuntimeAppHostnameAddInput
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppNetworkHostnameVerifyContract)
    networkHostnameVerify() {
        return procedure(domainAppNetworkHostnameVerifyContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    NETWORK_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppNetworkService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ requestId: string }>(input, {
                    requestId: '',
                })
                return yield* service
                    .verifyHostname(claims, params.requestId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppNetworkHostnameRemoveContract)
    networkHostnameRemove() {
        return procedure(domainAppNetworkHostnameRemoveContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    NETWORK_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppNetworkService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ requestId: string }>(input, {
                    requestId: '',
                })
                return yield* service
                    .removeHostname(claims, params.requestId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
