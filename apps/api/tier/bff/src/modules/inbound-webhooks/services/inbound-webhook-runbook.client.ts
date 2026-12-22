import { Context, Effect } from 'effect'

import {
    runbookContract as runtimeRunbookContract,
    runbookSystemTriggerContract,
} from '@deployer/runtime-contracts/modules/automation'
import type { PlatformSecretShape } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'

import { serviceAuthHeaders } from '@/clients/service-auth-context'

import { redactInboundWebhookError } from '../inbound-webhooks.rules'

import type { InboundWebhookRunbookInvalidCode } from '../inbound-webhooks.errors'

export type InboundWebhookRunbookInspection =
    | {
          readonly ok: true
          readonly runbook: {
              readonly id: string
              readonly organizationId: string
              readonly name: string
              readonly enabled: boolean
              readonly triggerKind: string
          }
      }
    | {
          readonly ok: false
          readonly code: 'runbook_missing' | 'runbook_unavailable'
          readonly reason: string
      }

export type InboundWebhookTriggerFailureCode =
    | InboundWebhookRunbookInvalidCode
    | 'runtime_unavailable'
    | 'platform_secret_unavailable'

export type InboundWebhookTriggerOutcome =
    | {
          readonly ok: true
          readonly run: {
              readonly id: string
              readonly status: string
          }
      }
    | {
          readonly ok: false
          readonly code: InboundWebhookTriggerFailureCode
          readonly reason: string
      }

export type InboundWebhookRunbookClientShape = {
    readonly inspectRunbook: (input: {
        readonly runbookId: string
    }) => Effect.Effect<InboundWebhookRunbookInspection>
    readonly triggerSystem: (input: {
        readonly runbookId: string
        readonly organizationId: string
        readonly dedupeKey: string
        readonly reason: string
        readonly deliveryId: string
    }) => Effect.Effect<InboundWebhookTriggerOutcome>
}

const MAX_ERROR_TEXT = 500

function boundedError(cause: unknown): string {
    const text =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' && cause !== null && 'message' in cause
              ? String((cause as { readonly message?: unknown }).message)
              : String(cause)
    return redactInboundWebhookError(text, MAX_ERROR_TEXT)
}

function errorStatusOf(cause: unknown): number | null {
    if (typeof cause !== 'object' || cause === null) return null
    const candidate = cause as {
        readonly status?: unknown
        readonly code?: unknown
        readonly data?: {
            readonly status?: unknown
            readonly code?: unknown
        } | null
    }
    for (const value of [candidate.status, candidate.data?.status]) {
        if (typeof value === 'number') return value
    }
    return null
}

function errorCodeOf(cause: unknown): string {
    if (typeof cause !== 'object' || cause === null) return ''
    const candidate = cause as {
        readonly code?: unknown
        readonly data?: { readonly code?: unknown } | null
    }
    for (const value of [candidate.code, candidate.data?.code]) {
        if (typeof value === 'string') return value
    }
    return ''
}

/**
 * BFF -> runtime runbook client for inbound webhooks.
 *
 * - `inspectRunbook` forwards the admin caller's credentials through the shared
 *   service auth context and asks the runtime's org-scoped `runbook.get`.
 * - `triggerSystem` signs a short-lived system-actor claim with the platform
 *   secret and calls the runtime's signed system trigger with trigger
 *   `'webhook'`. The platform secret is read in-process and never logged.
 */
export class InboundWebhookRunbookClient extends Context.Service<
    InboundWebhookRunbookClient,
    InboundWebhookRunbookClientShape
>()('bff/InboundWebhookRunbookClient') {
    static readonly live = class InboundWebhookRunbookClientImpl implements InboundWebhookRunbookClientShape {
        constructor(
            private readonly services: Pick<
                ServiceClientShape,
                'clientForWithHeaders'
            > = new ServiceClient.live(),
            private readonly secrets: PlatformSecretShape | null = null
        ) {}

        inspectRunbook(
            input: Parameters<
                InboundWebhookRunbookClientShape['inspectRunbook']
            >[0]
        ): ReturnType<InboundWebhookRunbookClientShape['inspectRunbook']> {
            const { services } = this
            return Effect.gen(function* () {
                const client = services.clientForWithHeaders(
                    'runtime',
                    runtimeRunbookContract,
                    () => serviceAuthHeaders('runtime')
                )
                const outcome = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const runbook = await client.get({
                            params: { id: input.runbookId },
                        })
                        signal.throwIfAborted()
                        return runbook
                    },
                    catch: (cause) => cause,
                }).pipe(Effect.result)
                if (outcome._tag === 'Failure') {
                    const cause = outcome.failure
                    const status = errorStatusOf(cause)
                    const code = errorCodeOf(cause)
                    if (
                        status === 404 ||
                        code === 'NOT_FOUND' ||
                        /not found/i.test(boundedError(cause))
                    ) {
                        return {
                            ok: false as const,
                            code: 'runbook_missing' as const,
                            reason: `runbook '${input.runbookId}' was not found or is not accessible in this organization`,
                        }
                    }
                    return {
                        ok: false as const,
                        code: 'runbook_unavailable' as const,
                        reason: boundedError(cause),
                    }
                }
                const runbook = outcome.success
                return {
                    ok: true as const,
                    runbook: {
                        id: runbook.id,
                        organizationId: runbook.organizationId,
                        name: runbook.name,
                        enabled: runbook.enabled,
                        triggerKind: runbook.triggerKind,
                    },
                }
            })
        }

        triggerSystem(
            input: Parameters<
                InboundWebhookRunbookClientShape['triggerSystem']
            >[0]
        ): ReturnType<InboundWebhookRunbookClientShape['triggerSystem']> {
            const { services, secrets } = this
            return Effect.gen(function* () {
                if (secrets === null) {
                    return {
                        ok: false as const,
                        code: 'platform_secret_unavailable' as const,
                        reason: 'the node platform secret is unavailable; configure it on the node before triggering runbooks',
                    }
                }
                const secret = yield* secrets.get()
                if (secret === null || secret === '') {
                    return {
                        ok: false as const,
                        code: 'platform_secret_unavailable' as const,
                        reason: 'the node platform secret is unavailable; configure it on the node before triggering runbooks',
                    }
                }
                const token = yield* Effect.try({
                    try: () =>
                        signSystemActorClaim(
                            {
                                source: 'bff-inbound-webhooks',
                                deliveryId: input.deliveryId,
                                aud: 'runtime',
                            },
                            secret
                        ),
                    catch: (cause) => cause,
                }).pipe(Effect.result)
                if (token._tag === 'Failure') {
                    return {
                        ok: false as const,
                        code: 'platform_secret_unavailable' as const,
                        reason: `the system-actor claim could not be signed: ${boundedError(token.failure)}`,
                    }
                }
                const headers = {
                    [SYSTEM_ACTOR_HEADER]: token.success,
                }
                const client = services.clientForWithHeaders(
                    'runtime',
                    runbookSystemTriggerContract,
                    () => headers
                )
                const outcome = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const run = await client({
                            params: { id: input.runbookId },
                            body: {
                                trigger: 'webhook',
                                reason: input.reason,
                                dedupeKey: input.dedupeKey,
                                organizationId: input.organizationId,
                            },
                        })
                        signal.throwIfAborted()
                        return run
                    },
                    catch: (cause) => cause,
                }).pipe(Effect.result)
                if (outcome._tag === 'Failure') {
                    const cause = outcome.failure
                    const status = errorStatusOf(cause)
                    const code = errorCodeOf(cause)
                    const message = boundedError(cause)
                    if (
                        status === 404 ||
                        code === 'NOT_FOUND' ||
                        /not found/i.test(message)
                    ) {
                        return {
                            ok: false as const,
                            code: 'runbook_missing' as const,
                            reason: `runbook '${input.runbookId}' was not found`,
                        }
                    }
                    if (status === 409 || code === 'CONFLICT') {
                        if (/disabled/i.test(message)) {
                            return {
                                ok: false as const,
                                code: 'runbook_disabled' as const,
                                reason: message,
                            }
                        }
                        if (/different organization/i.test(message)) {
                            return {
                                ok: false as const,
                                code: 'runbook_wrong_organization' as const,
                                reason: message,
                            }
                        }
                        return {
                            ok: false as const,
                            code: 'runbook_invalid_trigger' as const,
                            reason: message,
                        }
                    }
                    return {
                        ok: false as const,
                        code: 'runtime_unavailable' as const,
                        reason: message,
                    }
                }
                const run = outcome.success
                if (typeof run.id !== 'string' || run.id === '') {
                    return {
                        ok: false as const,
                        code: 'runtime_unavailable' as const,
                        reason: 'runtime returned no run id',
                    }
                }
                return {
                    ok: true as const,
                    run: { id: run.id, status: run.status },
                }
            })
        }
    }
}
