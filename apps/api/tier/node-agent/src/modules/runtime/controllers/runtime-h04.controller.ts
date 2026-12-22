import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeCdnPurgeCreateContract,
    runtimeCdnPurgeGetContract,
    runtimeCdnPurgeListContract,
    runtimeGatewayRevokeContract,
    runtimeGatewaySessionContract,
    runtimeGatewayTokenExchangeContract,
    runtimeNetworkHostnameAddContract,
    runtimeNetworkHostnameRemoveContract,
    runtimeNetworkHostnameVerifyContract,
    runtimeNetworkPortAllocateContract,
    runtimeNetworkPortExposeContract,
    runtimeNetworkPortReleaseContract,
    runtimeNetworkPortsListContract,
    runtimeNetworkUrlsListContract,
    runtimeSidecarCreateContract,
    runtimeSidecarGetContract,
    runtimeSidecarLogsContract,
    runtimeSidecarRemoveContract,
    runtimeSidecarStartContract,
    runtimeSidecarStopContract,
    runtimeSidecarsListContract,
    type RuntimeSidecarStartBody,
    runtimeWebhooksInboundCreateContract,
    runtimeWebhooksInboundDeleteContract,
    runtimeWebhooksInboundDeliveriesContract,
    runtimeWebhooksInboundListContract,
    runtimeWebhooksInboundRotateSecretContract,
    runtimeWebhooksOutboundCreateContract,
    runtimeWebhooksOutboundDeleteContract,
    runtimeWebhooksOutboundDeliveriesContract,
    runtimeWebhooksOutboundListContract,
    type RuntimeAppHostnameAddInput,
    type RuntimeAppPortAllocateInput,
    type RuntimeAppPortExposeInput,
    type RuntimeCdnPurgeCreateInput,
    type RuntimeCdnPurgeListQuery,
    type RuntimeGatewayRevokeInput,
    type RuntimeGatewayTokenExchangeInput,
    type RuntimeSidecarCreateInput,
    type RuntimeSidecarLogsQuery,
    type RuntimeWebhookEndpointCreateInput,
    type RuntimeWebhookEndpointRotateSecretInput,
    type RuntimeWebhookInboundDeliveriesQuery,
    type RuntimeWebhookOutboundDeliveriesQuery,
    type RuntimeWebhookSubscriptionCreateInput,
} from '@deployer/runtime-app-contracts'

import { RuntimeGatewayError } from '../gateway/runtime-gateway.errors'
import { parseBearerToken } from '../gateway/runtime-gateway.rules'
import { RuntimeGatewayService } from '../gateway/runtime-gateway.service'
import { RuntimeDomainGateway } from '../services/runtime-domain-gateway.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'

import {
    domainCallOf,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    traceparentOf,
    unwrapBody,
    unwrapBodyPart,
    type ContractErrorOptions,
    type RuntimeErrorBuilders,
} from './runtime.controller'

type H04ErrorBuilders = RuntimeErrorBuilders & {
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
    readonly INTERNAL: (options: ContractErrorOptions) => unknown
    readonly ABORTED: (options: ContractErrorOptions) => unknown
}

function mapGatewayError(
    error: RuntimeGatewayError,
    context: UnixContext,
    builders: H04ErrorBuilders
): unknown {
    const options = runtimeError(context, {
        statusCode: error.status,
        code: error.code,
        message: error.message,
        reason: error.reason,
        ...(error.code === 'RESOURCE_EXHAUSTED' ? { retryable: true } : {}),
        ...(error.retryAfterMs === undefined
            ? {}
            : { retryAfterMs: error.retryAfterMs }),
        details: error.details,
    })
    switch (error.code) {
        case 'INVALID_ARGUMENT':
            return builders.INVALID_ARGUMENT(options)
        case 'UNAUTHENTICATED':
            return builders.UNAUTHENTICATED(options)
        case 'PERMISSION_DENIED':
            return builders.PERMISSION_DENIED(options)
        case 'NOT_FOUND':
            return builders.NOT_FOUND(options)
        case 'CONFLICT':
            return builders.CONFLICT(options)
        case 'FAILED_PRECONDITION':
            return builders.FAILED_PRECONDITION(options)
        case 'RESOURCE_EXHAUSTED':
            return builders.RESOURCE_EXHAUSTED(options)
        case 'UNAVAILABLE':
            return builders.UNAVAILABLE(options)
        case 'DEADLINE_EXCEEDED':
            return builders.DEADLINE_EXCEEDED(options)
        case 'INTERNAL':
            return builders.INTERNAL(options)
    }
}

function mapH04Error(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeGatewayError) {
        return mapGatewayError(error, context, errors as H04ErrorBuilders)
    }
    return mapRuntimeError(error, context, errors)
}

function mapH04<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) => mapH04Error(error, context, errors))
    )
}

function recordUsage(
    context: UnixContext,
    bytesIn: number,
    bytesOut: number
): Effect.Effect<void> {
    return Effect.serviceOption(RuntimeUsageMeter).pipe(
        Effect.flatMap((meter) =>
            Effect.sync(() => {
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    bytesIn,
                    bytesOut
                )
            })
        )
    )
}

function runIdempotent<T, E, R>(
    context: UnixContext,
    procedureName: string,
    body: unknown,
    execute: () => Effect.Effect<T, E, R>,
    options: { readonly persistResponse?: boolean } = {}
) {
    return Effect.gen(function* () {
        const idempotency = yield* RuntimeIdempotencyService
        const result = yield* idempotency.run(
            {
                workload: {
                    workloadId: context.workload.workloadId,
                    deploymentId: context.workload.deploymentId,
                },
                procedure: procedureName,
                key: headerValue(context, 'idempotency-key'),
                body,
                requestId: context.requestId,
                ...(options.persistResponse === false
                    ? { persistResponse: false }
                    : {}),
            },
            execute
        )
        return result.value
    })
}

/**
 * H04 node-agent runtime procedures: local gateway token/session/revoke and
 * runtime-served network, webhooks, CDN purge and sidecar procedures proxied
 * to the runtime domain app routes.
 */
@Controller()
export class RuntimeH04Controller {
    tokenExchange() {
        return procedure(runtimeGatewayTokenExchangeContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/gateway/token', 'POST')
                const body = unwrapBody(
                    input
                ) as RuntimeGatewayTokenExchangeInput
                const token =
                    parseBearerToken(headerValue(context, 'authorization')) ??
                    ''
                const gateway = yield* RuntimeGatewayService
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'gateway.tokenExchange',
                        body,
                        () =>
                            gateway.exchange({
                                token,
                                input: body,
                                requestId: context.requestId,
                                traceparent:
                                    traceparentOf(context) ??
                                    headerValue(context, 'traceparent') ??
                                    null,
                            }),
                        { persistResponse: false }
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    session() {
        return procedure(runtimeGatewaySessionContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/gateway/session',
                    'GET'
                )
                const token =
                    parseBearerToken(headerValue(context, 'authorization')) ??
                    ''
                const gateway = yield* RuntimeGatewayService
                const result = yield* mapH04(
                    gateway
                        .sessionFromToken(token)
                        .pipe(
                            Effect.flatMap((sessionContext) =>
                                gateway.currentSession(
                                    sessionContext.session.sessionId
                                )
                            )
                        ),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    revoke() {
        return procedure(runtimeGatewayRevokeContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/gateway/revoke',
                    'POST'
                )
                const body = unwrapBody(input) as RuntimeGatewayRevokeInput
                const token =
                    parseBearerToken(headerValue(context, 'authorization')) ??
                    ''
                const gateway = yield* RuntimeGatewayService
                const current = yield* mapH04(
                    gateway.sessionFromToken(token),
                    context,
                    errors
                )
                const result = yield* mapH04(
                    runIdempotent(context, 'gateway.revoke', body, () =>
                        gateway.revoke(body, current, context.requestId)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    networkUrlsList() {
        return procedure(runtimeNetworkUrlsListContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/network/urls', 'GET')
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listNetworkUrls(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    networkHostnameAdd() {
        return procedure(runtimeNetworkHostnameAddContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/network/hostnames',
                    'POST'
                )
                const body = unwrapBody(input) as RuntimeAppHostnameAddInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(context, 'network.hostnames.add', body, () =>
                        gateway.addNetworkHostname(domainCallOf(context), body)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    networkHostnameVerify() {
        return procedure(runtimeNetworkHostnameVerifyContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/network/hostnames/{requestId}/verify',
                    'POST'
                )
                const params = input.params as { readonly requestId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'network.hostnames.verify',
                        params,
                        () =>
                            gateway.verifyNetworkHostname(
                                domainCallOf(context),
                                params.requestId
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    networkHostnameRemove() {
        return procedure(runtimeNetworkHostnameRemoveContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/network/hostnames/{requestId}',
                    'DELETE'
                )
                const params = input.params as { readonly requestId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'network.hostnames.remove',
                        params,
                        () =>
                            gateway.removeNetworkHostname(
                                domainCallOf(context),
                                params.requestId
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    networkPortsList() {
        return procedure(runtimeNetworkPortsListContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/network/ports', 'GET')
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listNetworkPorts(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    networkPortAllocate() {
        return procedure(runtimeNetworkPortAllocateContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/network/ports', 'POST')
                const body = unwrapBody(input) as RuntimeAppPortAllocateInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(context, 'network.ports.allocate', body, () =>
                        gateway.allocateNetworkPort(domainCallOf(context), body)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    networkPortExpose() {
        return procedure(runtimeNetworkPortExposeContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/network/ports/{publicationId}/expose',
                    'POST'
                )
                const params = input.params as {
                    readonly publicationId: string
                }
                const body = unwrapBodyPart(input) as RuntimeAppPortExposeInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'network.ports.expose',
                        { publicationId: params.publicationId, body },
                        () =>
                            gateway.exposeNetworkPort(
                                domainCallOf(context),
                                params.publicationId,
                                body
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    networkPortRelease() {
        return procedure(runtimeNetworkPortReleaseContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/network/ports/{publicationId}/release',
                    'POST'
                )
                const params = input.params as {
                    readonly publicationId: string
                }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'network.ports.release',
                        params,
                        () =>
                            gateway.releaseNetworkPort(
                                domainCallOf(context),
                                params.publicationId
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    webhooksInboundList() {
        return procedure(runtimeWebhooksInboundListContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/inbound',
                    'GET'
                )
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listInboundWebhooks(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    webhooksInboundCreate() {
        return procedure(runtimeWebhooksInboundCreateContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/inbound',
                    'POST'
                )
                const body = unwrapBody(
                    input
                ) as RuntimeWebhookEndpointCreateInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'webhooks.inbound.create',
                        body,
                        () =>
                            gateway.createInboundWebhook(
                                domainCallOf(context),
                                body
                            ),
                        { persistResponse: false }
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    webhooksInboundRotateSecret() {
        return procedure(runtimeWebhooksInboundRotateSecretContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/inbound/{endpointId}/rotate-secret',
                    'POST'
                )
                const params = input.params as { readonly endpointId: string }
                const body = unwrapBodyPart(
                    input
                ) as RuntimeWebhookEndpointRotateSecretInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'webhooks.inbound.rotateSecret',
                        { endpointId: params.endpointId, body },
                        () =>
                            gateway.rotateInboundWebhookSecret(
                                domainCallOf(context),
                                params.endpointId,
                                body
                            ),
                        { persistResponse: false }
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    webhooksInboundDelete() {
        return procedure(runtimeWebhooksInboundDeleteContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/inbound/{endpointId}',
                    'DELETE'
                )
                const params = input.params as { readonly endpointId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'webhooks.inbound.delete',
                        params,
                        () =>
                            gateway.deleteInboundWebhook(
                                domainCallOf(context),
                                params.endpointId
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    webhooksInboundDeliveries() {
        return procedure(runtimeWebhooksInboundDeliveriesContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/inbound/deliveries',
                    'GET'
                )
                const query =
                    input.query as RuntimeWebhookInboundDeliveriesQuery
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listInboundWebhookDeliveries(
                        domainCallOf(context),
                        query
                    ),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    webhooksOutboundList() {
        return procedure(runtimeWebhooksOutboundListContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/outbound',
                    'GET'
                )
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listOutboundWebhooks(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    webhooksOutboundCreate() {
        return procedure(runtimeWebhooksOutboundCreateContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/outbound',
                    'POST'
                )
                const body = unwrapBody(
                    input
                ) as RuntimeWebhookSubscriptionCreateInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'webhooks.outbound.create',
                        body,
                        () =>
                            gateway.createOutboundWebhook(
                                domainCallOf(context),
                                body
                            ),
                        { persistResponse: false }
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    webhooksOutboundDelete() {
        return procedure(runtimeWebhooksOutboundDeleteContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/outbound/{subscriptionId}',
                    'DELETE'
                )
                const params = input.params as {
                    readonly subscriptionId: string
                }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'webhooks.outbound.delete',
                        params,
                        () =>
                            gateway.deleteOutboundWebhook(
                                domainCallOf(context),
                                params.subscriptionId
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    webhooksOutboundDeliveries() {
        return procedure(runtimeWebhooksOutboundDeliveriesContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/webhooks/outbound/deliveries',
                    'GET'
                )
                const query =
                    input.query as RuntimeWebhookOutboundDeliveriesQuery
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listOutboundWebhookDeliveries(
                        domainCallOf(context),
                        query
                    ),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    cdnPurgesCreate() {
        return procedure(runtimeCdnPurgeCreateContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/cdn/purges', 'POST')
                const body = unwrapBody(input) as RuntimeCdnPurgeCreateInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(context, 'cdn.purges.create', body, () =>
                        gateway.createCdnPurge(domainCallOf(context), body)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    cdnPurgesList() {
        return procedure(runtimeCdnPurgeListContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/cdn/purges', 'GET')
                const query = input.query as RuntimeCdnPurgeListQuery
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listCdnPurges(domainCallOf(context), query),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    cdnPurgesGet() {
        return procedure(runtimeCdnPurgeGetContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/cdn/purges/{purgeId}',
                    'GET'
                )
                const params = input.params as { readonly purgeId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.getCdnPurge(domainCallOf(context), params.purgeId),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    sidecarsList() {
        return procedure(runtimeSidecarsListContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/sidecars', 'GET')
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.listSidecars(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    sidecarsCreate() {
        return procedure(runtimeSidecarCreateContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/sidecars', 'POST')
                const body = unwrapBody(input) as RuntimeSidecarCreateInput
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(context, 'sidecars.create', body, () =>
                        gateway.createSidecar(domainCallOf(context), body)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    sidecarsGet() {
        return procedure(runtimeSidecarGetContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/sidecars/{sidecarId}',
                    'GET'
                )
                const params = input.params as { readonly sidecarId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.getSidecar(domainCallOf(context), params.sidecarId),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    sidecarsStart() {
        return procedure(runtimeSidecarStartContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/sidecars/{sidecarId}/start',
                    'POST'
                )
                const params = input.params as { readonly sidecarId: string }
                const body = input.body as RuntimeSidecarStartBody | undefined
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(
                        context,
                        'sidecars.start',
                        { params, body },
                        () =>
                            gateway.startSidecar(
                                domainCallOf(context),
                                params.sidecarId,
                                body
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    sidecarsStop() {
        return procedure(runtimeSidecarStopContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/sidecars/{sidecarId}/stop',
                    'POST'
                )
                const params = input.params as { readonly sidecarId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(context, 'sidecars.stop', params, () =>
                        gateway.stopSidecar(
                            domainCallOf(context),
                            params.sidecarId
                        )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    sidecarsLogs() {
        return procedure(runtimeSidecarLogsContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/sidecars/{sidecarId}/logs',
                    'GET'
                )
                const params = input.params as { readonly sidecarId: string }
                const query = input.query as RuntimeSidecarLogsQuery
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    gateway.logsSidecar(
                        domainCallOf(context),
                        params.sidecarId,
                        query
                    ),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    sidecarsRemove() {
        return procedure(runtimeSidecarRemoveContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/sidecars/{sidecarId}',
                    'DELETE'
                )
                const params = input.params as { readonly sidecarId: string }
                const gateway = yield* RuntimeDomainGateway
                const result = yield* mapH04(
                    runIdempotent(context, 'sidecars.remove', params, () =>
                        gateway.removeSidecar(
                            domainCallOf(context),
                            params.sidecarId
                        )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result)
                )
                return result
            })
    }
}
