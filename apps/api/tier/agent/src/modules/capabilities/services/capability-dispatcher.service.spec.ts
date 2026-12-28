import { Cause, Context, Effect, Exit, Fiber } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import z from 'zod/v4'

import { AuthzDenied } from '@deployer/auth/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { AgentClients } from '@/clients/service-clients'
import type { AgentAuthorizationInput } from '@/core/access/agent-authorization.service'
import { AgentAuthorization } from '@/core/access/agent-authorization.service'

import { jsonSchemaOf, type CapabilityDefinition } from '../domain/capability'
import { CapabilityNotFound } from '../domain/errors/capability-not-found.error'
import { ConfirmationNotRequired } from '../domain/errors/confirmation-not-required.error'
import { PlanActorMismatch } from '../domain/errors/plan-actor-mismatch.error'
import { PlanArgumentsMismatch } from '../domain/errors/plan-arguments-mismatch.error'
import { PlanCapabilityMismatch } from '../domain/errors/plan-capability-mismatch.error'
import { PlanExpired } from '../domain/errors/plan-expired.error'
import { PlanHashRequired } from '../domain/errors/plan-hash-required.error'
import { PlanHashRequiresApproval } from '../domain/errors/plan-hash-requires-approval.error'
import { PlanNotFound } from '../domain/errors/plan-not-found.error'
import { PlanOrganizationMismatch } from '../domain/errors/plan-organization-mismatch.error'
import { PlanReplay } from '../domain/errors/plan-replay.error'
import { CapabilityRegistry } from '../registry/capability-registry.service'

import { CapabilityAuditService } from './capability-audit.service'
import { CapabilityAuthorizationService } from './capability-authorization.service'
import {
    CapabilityDispatcherService,
    type CapabilityInvokeContext,
} from './capability-dispatcher.service'
import { CapabilityValidatorService } from './capability-validator.service'
import {
    CapabilityPlanStore,
    type CapabilityPlanStoreShape,
} from './plan-store.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT_ID = '33333333-3333-4333-8333-333333333333'

const readInput = z.object({
    serviceId: z.string().optional().describe('Service id.'),
    projectId: z.string().optional().describe('Project id.'),
})
const writeInput = z.object({
    serviceId: z.string().optional().describe('Service id.'),
    projectId: z.string().optional().describe('Project id.'),
    deploymentId: z.string().optional().describe('Deployment id.'),
    replicas: z.number().int().min(0).max(100).optional().describe('Replicas.'),
})
const testOutput = z.object({ ok: z.boolean() })

function testCapability(input: {
    readonly id: string
    readonly schema: z.ZodType
    readonly requiresConfirmation: boolean
    readonly execute: CapabilityDefinition['execute']
    readonly scope?: CapabilityDefinition['scope']
    readonly requiredPermissions?: CapabilityDefinition['requiredPermissions']
    readonly risk?: CapabilityDefinition['risk']
}): CapabilityDefinition {
    return {
        id: input.id,
        name: `Test ${input.id}`,
        description: 'A dispatcher test capability.',
        domain: 'deployment',
        category: input.requiresConfirmation ? 'mutation' : 'inspection',
        keywords: ['test'],
        input: input.schema,
        output: testOutput,
        inputSchema: jsonSchemaOf(input.schema, 'input'),
        outputSchema: jsonSchemaOf(testOutput, 'output'),
        requiredPermissions: input.requiredPermissions ?? ['project:read'],
        scope: input.scope ?? 'project',
        risk: input.risk ?? (input.requiresConfirmation ? 'write' : 'read'),
        sideEffects: input.requiresConfirmation ? 'Writes test state.' : 'None',
        constraints: ['Test only.'],
        requiresConfirmation: input.requiresConfirmation,
        confirmationTtlSeconds: input.requiresConfirmation ? 300 : null,
        execute: input.execute,
    }
}

function sessionOf(id = 'user-1'): UserSession {
    return {
        session: { id: `session-${id}` },
        user: { id, role: 'owner' },
    } as unknown as UserSession
}

const apiKeySession = {
    session: { id: 'session-api-key' },
    user: {
        id: 'user-2',
        role: 'viewer',
        credential: {
            role: 'viewer',
            scope: { type: 'project', projectId: PROJECT_ID },
            permissions: ['project:read'],
        },
    },
} as unknown as UserSession

type SetupOptions = {
    readonly capabilities: readonly CapabilityDefinition[]
    readonly authorize?: (
        input: AgentAuthorizationInput
    ) => Effect.Effect<void, unknown>
    readonly now?: () => number
    readonly planStore?: CapabilityPlanStoreShape
}

function setup(options: SetupOptions) {
    const require = vi.fn((input: AgentAuthorizationInput) =>
        (options.authorize ?? (() => Effect.void))(input)
    )
    const agentAuthorization = { require } as unknown as Context.Service.Shape<
        typeof AgentAuthorization
    >
    const clients = {} as unknown as Context.Service.Shape<
        typeof AgentClients
    >
    const registry = new CapabilityRegistry.live(options.capabilities)
    const audit = new CapabilityAuditService.live({
        now: options.now ?? (() => 1_000),
    })
    const planStore =
        options.planStore ??
        new CapabilityPlanStore.live({
            now: options.now ?? (() => 1_000),
            ttlMs: 300_000,
        })
    const validator = new CapabilityValidatorService.live()
    const authorization = new CapabilityAuthorizationService.live()
    const dispatcher = new CapabilityDispatcherService.live()

    const program = (context: CapabilityInvokeContext) =>
        dispatcher
            .invoke(context)
            .pipe(
                Effect.provideService(CapabilityRegistry, registry),
                Effect.provideService(CapabilityAuditService, audit),
                Effect.provideService(CapabilityPlanStore, planStore),
                Effect.provideService(CapabilityValidatorService, validator),
                Effect.provideService(
                    CapabilityAuthorizationService,
                    authorization
                ),
                Effect.provideService(AgentAuthorization, agentAuthorization),
                Effect.provideService(AgentClients, clients)
            )

    return {
        require,
        audit,
        planStore,
        registry,
        program,
        invoke: (context: CapabilityInvokeContext) =>
            Effect.runPromise(program(context)),
        failureOf: async (context: CapabilityInvokeContext) => {
            const exit = await Effect.runPromiseExit(program(context))
            if (Exit.isSuccess(exit))
                throw new Error('expected the effect to fail')
            return Cause.squash(exit.cause)
        },
    }
}

const readCapability = (execute: CapabilityDefinition['execute']) =>
    testCapability({
        id: 'test.read',
        schema: readInput,
        requiresConfirmation: false,
        execute,
    })

const writeCapability = (execute: CapabilityDefinition['execute']) =>
    testCapability({
        id: 'test.write',
        schema: writeInput,
        requiresConfirmation: true,
        execute,
        risk: 'write',
    })

const invokeContext = (
    input: CapabilityInvokeContext['input'],
    overrides: Partial<Omit<CapabilityInvokeContext, 'input'>> = {}
): CapabilityInvokeContext => ({
    input,
    session: sessionOf(),
    organizationId: 'org-1',
    ...overrides,
})

describe('CapabilityDispatcherService', () => {
    it('fails with CapabilityNotFound for an unknown capability id', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [readCapability(execute)] })
        const failure = await h.failureOf(
            invokeContext({ capabilityId: 'unknown.capability', arguments: {} })
        )
        expect(failure).toBeInstanceOf(CapabilityNotFound)
        expect(execute).not.toHaveBeenCalled()
    })

    it('executes a read capability, sanitizes the result and audits it', async () => {
        const execute = vi.fn((_args: unknown) =>
            Effect.succeed({
                ok: true,
                token: 'secret-token-value',
                nested: { password: 'hunter2' },
            })
        )
        const h = setup({ capabilities: [readCapability(execute)] })
        const result = await h.invoke(
            invokeContext({
                capabilityId: 'test.read',
                arguments: { projectId: PROJECT_ID },
            })
        )

        expect(result.status).toBe('completed')
        if (result.status !== 'completed')
            throw new Error('expected completed output')
        expect(result.result.ok).toBe(true)
        const serialized = JSON.stringify(result.result)
        expect(serialized).not.toContain('secret-token-value')
        expect(serialized).not.toContain('hunter2')
        expect(serialized).toContain('[REDACTED]')
        expect(execute).toHaveBeenCalledTimes(1)
        expect(execute.mock.calls[0]?.[0]).toEqual({
            projectId: PROJECT_ID,
        })

        const entries = h.audit.list()
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({
            actorId: 'user-1',
            organizationId: 'org-1',
            capabilityId: 'test.read',
            risk: 'read',
            outcome: 'executed',
            auditId: result.auditId,
        })
    })

    it('rejects confirmation fields on a non-confirmation capability', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [readCapability(execute)] })
        const failure = await h.failureOf(
            invokeContext({
                capabilityId: 'test.read',
                arguments: {},
                approve: true,
            })
        )
        expect(failure).toBeInstanceOf(ConfirmationNotRequired)
        expect(execute).not.toHaveBeenCalled()
    })

    it('propagates permission denial without calling the domain implementation', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const denied = new AuthzDenied(
            'project:read',
            { kind: 'project', id: PROJECT_ID },
            'not granted'
        )
        const h = setup({
            capabilities: [
                testCapability({
                    id: 'test.read',
                    schema: readInput,
                    requiresConfirmation: false,
                    execute,
                    scope: 'project',
                }),
            ],
            authorize: () => Effect.fail(denied),
        })

        const failure = await h.failureOf(
            invokeContext({
                capabilityId: 'test.read',
                arguments: { projectId: PROJECT_ID },
            })
        )
        expect(failure).toBe(denied)
        expect(execute).not.toHaveBeenCalled()
        expect(h.audit.list()[0]).toMatchObject({ outcome: 'denied' })
    })

    it('keeps the session ceiling and exact project scope, never widening to platform', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({
            capabilities: [
                testCapability({
                    id: 'test.read',
                    schema: readInput,
                    requiresConfirmation: false,
                    execute,
                    scope: 'service',
                }),
            ],
        })
        await h.invoke(
            invokeContext(
                {
                    capabilityId: 'test.read',
                    arguments: { serviceId: SERVICE_ID, projectId: PROJECT_ID },
                },
                { session: apiKeySession }
            )
        )

        expect(h.require).toHaveBeenCalledWith(
            expect.objectContaining({
                session: apiKeySession,
                permissions: ['project:read'],
                scope: { kind: 'project', id: PROJECT_ID },
            })
        )
        const calledScope = h.require.mock.calls[0]?.[0]?.scope
        expect(calledScope?.kind).not.toBe('platform')
    })

    it('plans a confirmed write without calling the domain implementation', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [writeCapability(execute)] })
        const result = await h.invoke(
            invokeContext(
                {
                    capabilityId: 'test.write',
                    arguments: {
                        projectId: PROJECT_ID,
                        deploymentId: DEPLOYMENT_ID,
                        replicas: 2,
                    },
                },
                { correlationId: 'corr-1' }
            )
        )

        expect(result.status).toBe('plan')
        if (result.status !== 'plan') throw new Error('expected plan output')
        expect(result.planHash).toMatch(/^[0-9a-f]{64}$/)
        expect(Number.isNaN(Date.parse(result.expiresAt))).toBe(false)
        expect(result.summary).toContain('test.write')
        expect(result.summary).toContain(PROJECT_ID)
        expect(result.next).toContain('approve:true')
        expect(result.next).toContain(result.planHash)
        expect(result.requiredPermissions).toEqual(['project:read'])
        expect(execute).not.toHaveBeenCalled()
        expect(h.audit.list()[0]).toMatchObject({
            outcome: 'plan',
            planHash: result.planHash,
            correlationId: 'corr-1',
            auditId: result.auditId,
        })
    })

    it('rejects planHash without approve and approve without planHash', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [writeCapability(execute)] })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }

        const withHash = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                planHash: 'a'.repeat(64),
            })
        )
        expect(withHash).toBeInstanceOf(PlanHashRequiresApproval)

        const approveOnly = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
            })
        )
        expect(approveOnly).toBeInstanceOf(PlanHashRequired)
        expect(execute).not.toHaveBeenCalled()
    })

    it('executes a planned write once and refuses replay', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [writeCapability(execute)] })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const plan = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (plan.status !== 'plan') throw new Error('expected plan output')

        const result = await h.invoke(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(result.status).toBe('completed')
        expect(execute).toHaveBeenCalledTimes(1)
        expect(h.audit.list().map((entry) => entry.outcome)).toEqual([
            'plan',
            'executed',
        ])
        expect(h.audit.list()[1]?.planHash).toBe(plan.planHash)

        const replay = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(replay).toBeInstanceOf(PlanReplay)
        expect(execute).toHaveBeenCalledTimes(1)
    })

    it('refuses argument mismatch, wrong actor, wrong organization and wrong capability', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const otherExecute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({
            capabilities: [
                writeCapability(execute),
                testCapability({
                    id: 'test.write2',
                    schema: writeInput,
                    requiresConfirmation: true,
                    execute: otherExecute,
                }),
            ],
        })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const plan = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (plan.status !== 'plan') throw new Error('expected plan output')

        const mismatch = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: { ...args, replicas: 5 },
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(mismatch).toBeInstanceOf(PlanArgumentsMismatch)

        const wrongTarget = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: {
                    ...args,
                    deploymentId: '44444444-4444-4444-8444-444444444444',
                },
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(wrongTarget).toBeInstanceOf(PlanArgumentsMismatch)

        const wrongActor = await h.failureOf(
            invokeContext(
                {
                    capabilityId: 'test.write',
                    arguments: args,
                    approve: true,
                    planHash: plan.planHash,
                },
                { session: sessionOf('user-2') }
            )
        )
        expect(wrongActor).toBeInstanceOf(PlanActorMismatch)

        const wrongOrg = await h.failureOf(
            invokeContext(
                {
                    capabilityId: 'test.write',
                    arguments: args,
                    approve: true,
                    planHash: plan.planHash,
                },
                { organizationId: 'org-2' }
            )
        )
        expect(wrongOrg).toBeInstanceOf(PlanOrganizationMismatch)

        const wrongCapability = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write2',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(wrongCapability).toBeInstanceOf(PlanCapabilityMismatch)
        expect(execute).not.toHaveBeenCalled()
        expect(otherExecute).not.toHaveBeenCalled()
    })

    it('refuses an expired plan and issues a new unique plan on replan without refreshing the old expiry', async () => {
        let now = 1_000
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({
            capabilities: [writeCapability(execute)],
            now: () => now,
        })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const first = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (first.status !== 'plan') throw new Error('expected plan')
        expect(first.expiresAt).toBe(new Date(301_000).toISOString())

        now += 200_000
        const replanned = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (replanned.status !== 'plan') throw new Error('expected plan')
        expect(replanned.planHash).not.toBe(first.planHash)
        expect(replanned.expiresAt).toBe(new Date(501_000).toISOString())
        expect(Date.parse(replanned.expiresAt)).toBeGreaterThan(
            Date.parse(first.expiresAt)
        )

        now = 301_000
        const oldExpired = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: first.planHash,
            })
        )
        expect(oldExpired).toBeInstanceOf(PlanExpired)
        expect(execute).not.toHaveBeenCalled()

        const completed = await h.invoke(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: replanned.planHash,
            })
        )
        expect(completed.status).toBe('completed')

        now = 1_000_000
        const expiredPlan = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (expiredPlan.status !== 'plan') throw new Error('expected plan')
        now = Date.parse(expiredPlan.expiresAt)
        const expired = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: expiredPlan.planHash,
            })
        )
        expect(expired).toBeInstanceOf(PlanExpired)
    })

    it('re-checks authorization live after claiming a plan before executing', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        let calls = 0
        const h = setup({
            capabilities: [writeCapability(execute)],
            authorize: () => {
                calls += 1
                if (calls <= 2) return Effect.void
                return Effect.fail(
                    new AuthzDenied(
                        'project:read',
                        { kind: 'project', id: PROJECT_ID },
                        'revoked after planning'
                    )
                )
            },
        })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const plan = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (plan.status !== 'plan') throw new Error('expected plan')

        const failure = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(failure).toBeInstanceOf(AuthzDenied)
        expect(execute).not.toHaveBeenCalled()
        expect(h.require).toHaveBeenCalledTimes(3)
        expect(h.audit.list()).toContainEqual(
            expect.objectContaining({
                outcome: 'denied',
                planHash: plan.planHash,
                target: {
                    projectId: PROJECT_ID,
                    deploymentId: DEPLOYMENT_ID,
                },
            })
        )
    })

    it('propagates a typed domain failure, audits failed and never executes twice', async () => {
        const boom = new Error('domain failed')
        const execute = vi.fn(() => Effect.fail(boom))
        const h = setup({ capabilities: [readCapability(execute)] })
        const failure = await h.failureOf(
            invokeContext({
                capabilityId: 'test.read',
                arguments: { projectId: PROJECT_ID },
            })
        )
        expect(failure).toBe(boom)
        expect(h.audit.list().map((entry) => entry.outcome)).toEqual(['failed'])
        expect(execute).toHaveBeenCalledTimes(1)
    })

    it('does not record an executed audit when the domain effect is interrupted', async () => {
        const execute = vi.fn(() => Effect.never)
        const h = setup({ capabilities: [readCapability(execute)] })
        const fiber = Effect.runFork(
            h.program(
                invokeContext({
                    capabilityId: 'test.read',
                    arguments: { projectId: PROJECT_ID },
                })
            )
        )
        await new Promise((resolve) => setTimeout(resolve, 10))
        await Effect.runPromise(Fiber.interrupt(fiber))
        expect(
            h.audit.list().some((entry) => entry.outcome === 'executed')
        ).toBe(false)
        expect(execute).toHaveBeenCalled()
    })

    it('allows exactly one execution under concurrent approvals of the same planHash', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [writeCapability(execute)] })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const plan = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (plan.status !== 'plan') throw new Error('expected plan output')

        const approval = () =>
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        const settled = await Promise.allSettled([
            h.invoke(approval()),
            h.invoke(approval()),
        ])
        const completed = settled.flatMap((result) =>
            result.status === 'fulfilled' ? [result.value] : []
        )
        const failures = settled.flatMap((result) =>
            result.status === 'rejected' ? [result.reason] : []
        )

        expect(completed).toHaveLength(1)
        expect(completed[0]?.status).toBe('completed')
        expect(failures).toHaveLength(1)
        expect(failures[0]).toBeInstanceOf(PlanReplay)
        expect(execute).toHaveBeenCalledTimes(1)
        expect(
            h.audit.list().filter((entry) => entry.outcome === 'executed')
        ).toHaveLength(1)
    })

    it('does not re-enable a consumed plan when approval and replan run concurrently', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [writeCapability(execute)] })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const first = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (first.status !== 'plan') throw new Error('expected plan output')

        const [approval, replan] = await Promise.all([
            h.invoke(
                invokeContext({
                    capabilityId: 'test.write',
                    arguments: args,
                    approve: true,
                    planHash: first.planHash,
                })
            ),
            h.invoke(
                invokeContext({ capabilityId: 'test.write', arguments: args })
            ),
        ])
        expect(approval.status).toBe('completed')
        if (replan.status !== 'plan') throw new Error('expected replan output')
        expect(replan.planHash).not.toBe(first.planHash)
        expect(execute).toHaveBeenCalledTimes(1)

        const oldReplay = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: first.planHash,
            })
        )
        expect(oldReplay).toBeInstanceOf(PlanReplay)
        expect(execute).toHaveBeenCalledTimes(1)
    })

    it('replan after execution returns a new plan; old plan stays replay-refused and new plan executes later', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = setup({ capabilities: [writeCapability(execute)] })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const first = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (first.status !== 'plan') throw new Error('expected plan output')
        const firstApproval = invokeContext({
            capabilityId: 'test.write',
            arguments: args,
            approve: true,
            planHash: first.planHash,
        })
        await h.invoke(firstApproval)
        expect(execute).toHaveBeenCalledTimes(1)

        const second = await h.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (second.status !== 'plan') throw new Error('expected replan output')
        expect(second.planHash).not.toBe(first.planHash)

        const oldReplay = await h.failureOf(firstApproval)
        expect(oldReplay).toBeInstanceOf(PlanReplay)
        expect(execute).toHaveBeenCalledTimes(1)

        const completed = await h.invoke(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: second.planHash,
            })
        )
        expect(completed.status).toBe('completed')
        expect(execute).toHaveBeenCalledTimes(2)

        const secondReplay = await h.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: second.planHash,
            })
        )
        expect(secondReplay).toBeInstanceOf(PlanReplay)
        expect(execute).toHaveBeenCalledTimes(2)
    })

    it('invalidates an unexecuted plan across a new planStore instance (restart)', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const capability = writeCapability(execute)
        const h1 = setup({ capabilities: [capability] })
        const args = { projectId: PROJECT_ID, deploymentId: DEPLOYMENT_ID }
        const plan = await h1.invoke(
            invokeContext({ capabilityId: 'test.write', arguments: args })
        )
        if (plan.status !== 'plan') throw new Error('expected plan output')

        const h2 = setup({
            capabilities: [capability],
            planStore: new CapabilityPlanStore.live({
                now: () => 1_000,
                ttlMs: 300_000,
            }),
        })
        const failure = await h2.failureOf(
            invokeContext({
                capabilityId: 'test.write',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(failure).toBeInstanceOf(PlanNotFound)
        expect(execute).not.toHaveBeenCalled()
        expect(h2.audit.list()).toContainEqual(
            expect.objectContaining({
                outcome: 'failed',
                planHash: plan.planHash,
                target: {
                    projectId: PROJECT_ID,
                    deploymentId: DEPLOYMENT_ID,
                },
            })
        )
    })

    it('audits explicit targets for plan and executed outcomes, including serviceIds arrays', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const capability = testCapability({
            id: 'test.release',
            schema: z.object({
                projectId: z.string(),
                serviceIds: z.array(z.string()),
            }),
            requiresConfirmation: true,
            execute,
        })
        const h = setup({ capabilities: [capability] })
        const args = {
            projectId: PROJECT_ID,
            serviceIds: [SERVICE_ID, DEPLOYMENT_ID],
        }
        const plan = await h.invoke(
            invokeContext({ capabilityId: 'test.release', arguments: args })
        )
        if (plan.status !== 'plan') throw new Error('expected plan output')
        expect(plan.summary).toContain(
            `serviceIds=${SERVICE_ID}, ${DEPLOYMENT_ID}`
        )

        const completed = await h.invoke(
            invokeContext({
                capabilityId: 'test.release',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(completed.status).toBe('completed')

        const entries = h.audit.list()
        expect(entries.find((entry) => entry.outcome === 'plan')).toMatchObject(
            {
                planHash: plan.planHash,
                target: {
                    projectId: PROJECT_ID,
                    serviceIds: [SERVICE_ID, DEPLOYMENT_ID],
                },
            }
        )
        expect(
            entries.find((entry) => entry.outcome === 'executed')
        ).toMatchObject({
            planHash: plan.planHash,
            target: {
                projectId: PROJECT_ID,
                serviceIds: [SERVICE_ID, DEPLOYMENT_ID],
            },
        })
    })

    it('audits the raw target for denied and validation-failed records and the normalized target for execution failures', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const denied = new AuthzDenied(
            'project:read',
            { kind: 'project', id: PROJECT_ID },
            'not granted'
        )
        const deniedHandler = setup({
            capabilities: [readCapability(execute)],
            authorize: () => Effect.fail(denied),
        })
        await deniedHandler.failureOf(
            invokeContext({
                capabilityId: 'test.read',
                arguments: {
                    projectId: PROJECT_ID,
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    serviceIds: [SERVICE_ID, DEPLOYMENT_ID],
                },
            })
        )
        expect(deniedHandler.audit.list()).toContainEqual(
            expect.objectContaining({
                outcome: 'denied',
                target: {
                    projectId: PROJECT_ID,
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    serviceIds: [SERVICE_ID, DEPLOYMENT_ID],
                },
            })
        )

        const invalidHandler = setup({
            capabilities: [
                testCapability({
                    id: 'test.invalid',
                    schema: z.object({
                        projectId: z.string(),
                        replicas: z.number().int(),
                    }),
                    requiresConfirmation: false,
                    execute,
                }),
            ],
        })
        const invalidFailure = await invalidHandler.failureOf(
            invokeContext({
                capabilityId: 'test.invalid',
                arguments: {
                    projectId: PROJECT_ID,
                    serviceId: SERVICE_ID,
                    replicas: 'two',
                },
            })
        )
        expect(invalidFailure).toBeDefined()
        expect(execute).not.toHaveBeenCalled()
        expect(invalidHandler.audit.list()).toContainEqual(
            expect.objectContaining({
                outcome: 'failed',
                target: { projectId: PROJECT_ID, serviceId: SERVICE_ID },
            })
        )

        const boom = new Error('domain failed')
        const failingExecute = vi.fn(() => Effect.fail(boom))
        const failingHandler = setup({
            capabilities: [readCapability(failingExecute)],
        })
        await failingHandler.failureOf(
            invokeContext({
                capabilityId: 'test.read',
                arguments: {
                    projectId: PROJECT_ID,
                    serviceId: SERVICE_ID,
                },
            })
        )
        expect(failingHandler.audit.list()).toContainEqual(
            expect.objectContaining({
                outcome: 'failed',
                target: { projectId: PROJECT_ID, serviceId: SERVICE_ID },
            })
        )
    })
})
