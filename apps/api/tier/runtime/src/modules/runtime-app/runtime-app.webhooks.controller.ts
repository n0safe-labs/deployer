import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeDomainAppContract,
    type RuntimeScope,
} from '@deployer/runtime-app-contracts'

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
import { RuntimeAppWebhooksService } from './runtime-app.webhooks.service'

const WEBHOOKS_READ_SCOPES = [
    'webhooks.read',
] as const satisfies readonly RuntimeScope[]
const WEBHOOKS_MANAGE_SCOPES = [
    'webhooks.manage',
] as const satisfies readonly RuntimeScope[]

/** Runtime-app H04 F3 webhook configuration/delivery procedures. */
@Controller()
export class RuntimeAppWebhooksController {
    @Implement(runtimeDomainAppContract.webhooksInboundList)
    webhooksInboundList() {
        return procedure(runtimeDomainAppContract.webhooksInboundList)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_READ_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .listInbound(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksInboundCreate)
    webhooksInboundCreate() {
        return procedure(runtimeDomainAppContract.webhooksInboundCreate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .createInbound(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksInboundRotateSecret)
    webhooksInboundRotateSecret() {
        return procedure(runtimeDomainAppContract.webhooksInboundRotateSecret)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { endpointId?: string } },
                    { endpointId: '' }
                )
                return yield* service
                    .rotateInboundSecret(
                        claims,
                        params.endpointId ?? '',
                        bodyOf(input)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksInboundDelete)
    webhooksInboundDelete() {
        return procedure(runtimeDomainAppContract.webhooksInboundDelete)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as { params?: { endpointId?: string } },
                    { endpointId: '' }
                )
                return yield* service
                    .deleteInbound(claims, params.endpointId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksInboundDeliveries)
    webhooksInboundDeliveries() {
        return procedure(runtimeDomainAppContract.webhooksInboundDeliveries)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_READ_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                const query = queryOf(
                    input as never as { query?: Record<string, unknown> },
                    {} as Record<string, unknown>
                )
                return yield* service
                    .listInboundDeliveries(claims, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksOutboundList)
    webhooksOutboundList() {
        return procedure(runtimeDomainAppContract.webhooksOutboundList)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_READ_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .listOutbound(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksOutboundCreate)
    webhooksOutboundCreate() {
        return procedure(runtimeDomainAppContract.webhooksOutboundCreate)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                return yield* service
                    .createOutbound(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksOutboundDelete)
    webhooksOutboundDelete() {
        return procedure(runtimeDomainAppContract.webhooksOutboundDelete)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_MANAGE_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf(
                    input as never as {
                        params?: { subscriptionId?: string }
                    },
                    { subscriptionId: '' }
                )
                return yield* service
                    .deleteOutbound(claims, params.subscriptionId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.webhooksOutboundDeliveries)
    webhooksOutboundDeliveries() {
        return procedure(runtimeDomainAppContract.webhooksOutboundDeliveries)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    WEBHOOKS_READ_SCOPES
                )
                const service = yield* RuntimeAppWebhooksService
                const builders = errors as unknown as G03ErrorBuilders
                const query = queryOf(
                    input as never as { query?: Record<string, unknown> },
                    {} as Record<string, unknown>
                )
                return yield* service
                    .listOutboundDeliveries(claims, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
