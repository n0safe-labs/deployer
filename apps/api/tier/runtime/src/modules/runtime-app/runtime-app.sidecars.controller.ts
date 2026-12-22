import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    domainAppSidecarsCreateContract,
    domainAppSidecarsGetContract,
    domainAppSidecarsListContract,
    domainAppSidecarsLogsContract,
    domainAppSidecarsRemoveContract,
    domainAppSidecarsStartContract,
    domainAppSidecarsStopContract,
} from '@deployer/runtime-app-contracts/modules/sidecars/index'
import type { RuntimeScope } from '@deployer/runtime-app-contracts'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppSidecarsService } from './runtime-app.sidecars.service'

const SIDECARS_READ_SCOPES = [
    'sidecars.read',
] as const satisfies readonly RuntimeScope[]
const SIDECARS_MANAGE_SCOPES = [
    'sidecars.manage',
] as const satisfies readonly RuntimeScope[]

/** Runtime-app H04 dynamic sidecar routes: create/list/get/start/stop/logs/remove. */
@Controller()
export class RuntimeAppSidecarsController {
    @Implement(domainAppSidecarsListContract)
    sidecarsList() {
        return procedure(domainAppSidecarsListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_READ_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .listSidecars(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSidecarsCreateContract)
    sidecarsCreate() {
        return procedure(domainAppSidecarsCreateContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .createSidecar(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSidecarsGetContract)
    sidecarsGet() {
        return procedure(domainAppSidecarsGetContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_READ_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { sidecarId?: string } },
                    { sidecarId: '' }
                )
                return yield* service
                    .getSidecar(claims, params.sidecarId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSidecarsStartContract)
    sidecarsStart() {
        return procedure(domainAppSidecarsStartContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { sidecarId?: string } },
                    { sidecarId: '' }
                )
                const body = (
                    input as never as { readonly body?: unknown } | undefined
                )?.body
                return yield* service
                    .startSidecar(claims, params.sidecarId ?? '', body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSidecarsStopContract)
    sidecarsStop() {
        return procedure(domainAppSidecarsStopContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { sidecarId?: string } },
                    { sidecarId: '' }
                )
                return yield* service
                    .stopSidecar(claims, params.sidecarId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSidecarsLogsContract)
    sidecarsLogs() {
        return procedure(domainAppSidecarsLogsContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_READ_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { sidecarId?: string } },
                    { sidecarId: '' }
                )
                const query = queryOf(
                    input as never as { query?: Record<string, unknown> },
                    {} as Record<string, unknown>
                )
                return yield* service
                    .logsSidecar(claims, params.sidecarId ?? '', query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSidecarsRemoveContract)
    sidecarsRemove() {
        return procedure(domainAppSidecarsRemoveContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SIDECARS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppSidecarsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { sidecarId?: string } },
                    { sidecarId: '' }
                )
                return yield* service
                    .removeSidecar(claims, params.sidecarId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
