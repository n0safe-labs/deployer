import { Context, Effect } from 'effect'

import {
    jsonObjectSchema,
    type CapabilityInvokeOutput,
    type JsonValue,
} from '@deployer/agent-contracts'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { AgentClients } from '@/clients/service-clients'
import { actorFromUserSession } from '@/core/access/actor'
import type { AgentAuthorization } from '@/core/access/agent-authorization.service'
import { sanitizeJsonObject } from '@/core/sanitization/sanitize'

import { ConfirmationNotRequired } from '../domain/errors/confirmation-not-required.error'
import { InvalidCapabilityInput } from '../domain/errors/invalid-capability-input.error'
import { PlanHashRequired } from '../domain/errors/plan-hash-required.error'
import { PlanHashRequiresApproval } from '../domain/errors/plan-hash-requires-approval.error'
import { targetIdsOf, type CapabilityTarget } from '../domain/target'
import { CapabilityRegistry } from '../registry/capability-registry.service'

import { CapabilityAuditService } from './capability-audit.service'
import { CapabilityAuthorizationService } from './capability-authorization.service'
import { CapabilityValidatorService } from './capability-validator.service'
import { CapabilityPlanStore } from './plan-store.service'

import type { CapabilityDefinition, JsonObject } from '../domain/capability'

export type CapabilityInvokeInputPayload = {
    readonly capabilityId: string
    readonly arguments?: Record<string, JsonValue>
    readonly approve?: boolean
    readonly planHash?: string
}

export type CapabilityInvokeContext = {
    readonly input: CapabilityInvokeInputPayload
    readonly session: UserSession
    readonly organizationId: string
    readonly correlationId?: string
}

export type CapabilityDispatcherRequirements =
    | CapabilityRegistry
    | CapabilityAuthorizationService
    | CapabilityValidatorService
    | CapabilityPlanStore
    | CapabilityAuditService
    | AgentClients
    | AgentAuthorization

export type CapabilityDispatcherShape = {
    readonly invoke: (
        context: CapabilityInvokeContext
    ) => Effect.Effect<
        CapabilityInvokeOutput,
        unknown,
        CapabilityDispatcherRequirements
    >
}

function sanitizedArgsOf(args: JsonObject): JsonObject {
    const parsed = jsonObjectSchema.safeParse(sanitizeJsonObject(args))
    return parsed.success ? parsed.data : {}
}

function sanitizedResultOf(value: unknown): JsonObject | null {
    const parsed = jsonObjectSchema.safeParse(sanitizeJsonObject(value))
    return parsed.success ? parsed.data : null
}

function failureText(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { readonly publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                error
            )
            if (typeof message === 'string' && message.trim() !== '') {
                return message
            }
        }
        const message = (error as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') {
            return message
        }
        const tag = (error as { readonly _tag?: unknown })._tag
        if (typeof tag === 'string' && tag.trim() !== '') return tag
    }
    return typeof error === 'string' && error.trim() !== ''
        ? error
        : 'Capability invocation failed'
}

function formatTargetValue(value: string | readonly string[]): string {
    return typeof value === 'string' ? value : value.join(', ')
}

function planSummaryOf(
    capability: CapabilityDefinition,
    target: CapabilityTarget
): string {
    const parts = Object.entries(target)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}=${formatTargetValue(value)}`)
    const targetText = parts.length === 0 ? '' : ` for ${parts.join(', ')}`
    return `Plan to run ${capability.id} (${capability.name})${targetText} with risk ${capability.risk}; no changes have been made.`
}

/** The capability gateway: authorize, validate, plan/approve, execute, sanitize, audit. */
export class CapabilityDispatcherService extends Context.Service<
    CapabilityDispatcherService,
    CapabilityDispatcherShape
>()('agent/CapabilityDispatcherService') {
    static readonly live = class CapabilityDispatcherServiceImpl implements CapabilityDispatcherShape {
        invoke(
            context: CapabilityInvokeContext
        ): ReturnType<CapabilityDispatcherShape['invoke']> {
            const { input, session, organizationId } = context
            return Effect.gen(function* () {
                const registry = yield* CapabilityRegistry
                const audit = yield* CapabilityAuditService
                const capability = yield* registry.find(input.capabilityId)
                const actorId = actorFromUserSession(session).id
                const rawArgs: Record<string, JsonValue> = input.arguments ?? {}
                const rawTarget = targetIdsOf(rawArgs)
                const baseAudit = {
                    actorId,
                    organizationId,
                    capabilityId: capability.id,
                    risk: capability.risk,
                    ...(context.correlationId === undefined
                        ? {}
                        : { correlationId: context.correlationId }),
                }

                const authorization = yield* CapabilityAuthorizationService
                yield* authorization
                    .authorize({ capability, session, args: rawArgs })
                    .pipe(
                        Effect.tapError((error) =>
                            audit.record({
                                ...baseAudit,
                                target: rawTarget,
                                argsSummary: sanitizedArgsOf(rawArgs),
                                outcome: 'denied',
                                error: failureText(error),
                            })
                        )
                    )

                const validator = yield* CapabilityValidatorService
                const parsed = yield* validator
                    .validate(capability, rawArgs)
                    .pipe(
                        Effect.tapError((error) =>
                            audit.record({
                                ...baseAudit,
                                target: rawTarget,
                                argsSummary: sanitizedArgsOf(rawArgs),
                                outcome: 'failed',
                                error: failureText(error),
                            })
                        )
                    )
                const normalized = jsonObjectSchema.safeParse(parsed)
                if (!normalized.success) {
                    const error = new InvalidCapabilityInput({
                        capabilityId: capability.id,
                        issues: normalized.error.issues.map((issue) => ({
                            path: issue.path
                                .map((part) => String(part))
                                .join('.'),
                            message: issue.message,
                        })),
                    })
                    yield* audit.record({
                        ...baseAudit,
                        target: rawTarget,
                        argsSummary: sanitizedArgsOf(rawArgs),
                        outcome: 'failed',
                        error: failureText(error),
                    })
                    return yield* Effect.fail(error)
                }
                const args = normalized.data
                const argsSummary = sanitizedArgsOf(args)
                const target = targetIdsOf(args)

                const execute = (planHash?: string) =>
                    Effect.gen(function* () {
                        const clients = yield* AgentClients
                        const rawResult = yield* capability
                            .execute(args, { clients })
                            .pipe(
                                Effect.catch((error) =>
                                    audit
                                        .record({
                                            ...baseAudit,
                                            target,
                                            argsSummary,
                                            outcome: 'failed',
                                            ...(planHash === undefined
                                                ? {}
                                                : { planHash }),
                                            error: failureText(error),
                                        })
                                        .pipe(
                                            Effect.flatMap(() =>
                                                Effect.fail(error)
                                            )
                                        )
                                )
                            )
                        const result = sanitizedResultOf(rawResult)
                        if (result === null) {
                            return yield* Effect.die(
                                'Capability result was not a JSON object'
                            )
                        }
                        const recorded = yield* audit.record({
                            ...baseAudit,
                            target,
                            argsSummary,
                            outcome: 'executed',
                            ...(planHash === undefined ? {} : { planHash }),
                        })
                        return {
                            status: 'completed' as const,
                            capabilityId: capability.id,
                            result,
                            auditId: recorded.auditId,
                        }
                    })

                if (capability.requiresConfirmation) {
                    if (input.approve !== true) {
                        if (input.planHash !== undefined) {
                            const error = new PlanHashRequiresApproval({
                                capabilityId: capability.id,
                            })
                            yield* audit.record({
                                ...baseAudit,
                                target,
                                argsSummary,
                                outcome: 'failed',
                                error: failureText(error),
                            })
                            return yield* Effect.fail(error)
                        }
                        const planStore = yield* CapabilityPlanStore
                        const plan = yield* planStore.createOrRefresh({
                            capabilityId: capability.id,
                            arguments: args,
                            target,
                            actorId,
                            organizationId,
                        })
                        const recorded = yield* audit.record({
                            ...baseAudit,
                            target,
                            argsSummary,
                            outcome: 'plan',
                            planHash: plan.planHash,
                        })
                        return {
                            status: 'plan' as const,
                            capabilityId: capability.id,
                            planHash: plan.planHash,
                            expiresAt: plan.expiresAt,
                            summary: planSummaryOf(capability, target),
                            risk: capability.risk,
                            requiredPermissions: [
                                ...capability.requiredPermissions,
                            ],
                            next: `Repeat this exact call with approve:true and planHash '${plan.planHash}' before ${plan.expiresAt}. Nothing has been executed yet.`,
                            auditId: recorded.auditId,
                        }
                    }

                    const planHash = input.planHash
                    if (planHash === undefined || planHash.trim() === '') {
                        const error = new PlanHashRequired({
                            capabilityId: capability.id,
                        })
                        yield* audit.record({
                            ...baseAudit,
                            target,
                            argsSummary,
                            outcome: 'failed',
                            error: failureText(error),
                        })
                        return yield* Effect.fail(error)
                    }

                    const planStore = yield* CapabilityPlanStore
                    yield* planStore
                        .claim({
                            planHash,
                            capabilityId: capability.id,
                            arguments: args,
                            target,
                            actorId,
                            organizationId,
                        })
                        .pipe(
                            Effect.tapError((error) =>
                                audit.record({
                                    ...baseAudit,
                                    target,
                                    argsSummary,
                                    outcome: 'failed',
                                    planHash,
                                    error: failureText(error),
                                })
                            )
                        )

                    // Re-check permission live after the plan is consumed, before any write.
                    yield* authorization
                        .authorize({ capability, session, args })
                        .pipe(
                            Effect.tapError((error) =>
                                audit.record({
                                    ...baseAudit,
                                    target,
                                    argsSummary,
                                    outcome: 'denied',
                                    planHash,
                                    error: failureText(error),
                                })
                            )
                        )

                    return yield* execute(planHash)
                }

                if (
                    input.approve !== undefined ||
                    input.planHash !== undefined
                ) {
                    const error = new ConfirmationNotRequired({
                        capabilityId: capability.id,
                    })
                    yield* audit.record({
                        ...baseAudit,
                        target,
                        argsSummary,
                        outcome: 'failed',
                        error: failureText(error),
                    })
                    return yield* Effect.fail(error)
                }

                return yield* execute()
            })
        }
    }
}
