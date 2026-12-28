import { Context, Effect, Exit, Cause } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import z from 'zod/v4'

import type {
    CapabilityRisk,
    CapabilityScope,
    JsonValue,
} from '@deployer/agent-contracts'
import { AuthzDenied, type Permission } from '@deployer/auth/authz'
import {
    Authz,
    type AuthzQuery,
    type AuthzShape,
    type PermissionStore,
} from '@deployer/nest-effect/authz'
import { actorCeilingStore } from '@deployer/shared/core/authz/access-policy/access-policy'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { AgentClients } from '@/clients/service-clients'
import { AgentAuthorization } from '@/core/access/agent-authorization.service'

import { jsonSchemaOf, type CapabilityDefinition } from '../domain/capability'
import { CapabilityNotFound } from '../domain/errors/capability-not-found.error'
import { PlanReplay } from '../domain/errors/plan-replay.error'
import { builtinCapabilities } from '../registry/builtin-capabilities'
import { CapabilityRegistry } from '../registry/capability-registry.service'

import { CapabilityAuditService } from './capability-audit.service'
import { CapabilityAuthorizationService } from './capability-authorization.service'
import {
    CapabilityDispatcherService,
    type CapabilityInvokeContext,
} from './capability-dispatcher.service'
import { CapabilityValidatorService } from './capability-validator.service'
import { CapabilityPlanStore } from './plan-store.service'

const PROJECT_A = '11111111-1111-4111-8111-111111111111'
const PROJECT_B = '11111111-1111-4111-8111-222222222222'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const DEPLOYMENT_ID = '33333333-3333-4333-8333-333333333333'
const TARGET_DEPLOYMENT_ID = '33333333-3333-4333-8333-444444444444'
const ENVIRONMENT_ID = '44444444-4444-4444-8444-444444444444'
const RELEASE_SET_ID = '55555555-5555-4555-8555-555555555555'
const DATABASE_ID = '66666666-6666-4666-8666-666666666666'

type Boundary = 'checked' | 'delegated'

type InventoryRow = {
    readonly id: string
    readonly requiredPermissions: readonly Permission[]
    readonly scope: CapabilityScope
    readonly risk: CapabilityRisk
    readonly requiresConfirmation: boolean
    readonly confirmationTtlSeconds: number | null
    readonly boundary: Boundary
    readonly args: Record<string, JsonValue>
    readonly expectedScope?: { readonly kind: string; readonly id?: string }
}

/**
 * The explicit 30-capability inventory.
 *
 * `boundary: 'checked'` means the capability authorization boundary passes the
 * required permissions and scope to Authz. `boundary: 'delegated'` means the
 * boundary intentionally does NOT call Authz for that call shape: the owning
 * domain service resolves the resource and enforces the permission and
 * credential ceiling itself. Representative args make that classification
 * concrete (project hints are included where the schema allows them).
 */
const INVENTORY: readonly InventoryRow[] = [
    {
        id: 'projects.list',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'delegated',
        args: {},
    },
    {
        id: 'projects.get',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'services.list',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'services.get',
        requiredPermissions: ['service:read'],
        scope: 'service',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'delegated',
        args: { serviceId: SERVICE_ID },
    },
    {
        id: 'deployments.list',
        requiredPermissions: ['deployment:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.get',
        requiredPermissions: ['deployment:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { deploymentId: DEPLOYMENT_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.logs',
        requiredPermissions: ['deployment:logs:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { deploymentId: DEPLOYMENT_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.diagnose',
        requiredPermissions: ['deployment:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { deploymentId: DEPLOYMENT_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.plan',
        requiredPermissions: ['deployment:read'],
        scope: 'service',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'delegated',
        args: { serviceId: SERVICE_ID },
    },
    {
        id: 'environments.list',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'domains.list',
        requiredPermissions: ['domain:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'groups.schema',
        requiredPermissions: ['settings:read'],
        scope: 'platform',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: {},
        expectedScope: { kind: 'platform' },
    },
    {
        id: 'releaseSets.list',
        requiredPermissions: ['deployment:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'releaseSets.get',
        requiredPermissions: ['deployment:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { releaseSetId: RELEASE_SET_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'approvals.list',
        requiredPermissions: ['approval:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'fleet.nodes',
        requiredPermissions: ['node:read'],
        scope: 'platform',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: {},
        expectedScope: { kind: 'platform' },
    },
    {
        id: 'previews.list',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'platform.health',
        requiredPermissions: ['cluster:read'],
        scope: 'platform',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: {},
        expectedScope: { kind: 'platform' },
    },
    {
        id: 'databases.list',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'databases.get',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { databaseId: DATABASE_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'databases.backups',
        requiredPermissions: ['project:read'],
        scope: 'project',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: { databaseId: DATABASE_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'backups.list',
        requiredPermissions: ['settings:read'],
        scope: 'platform',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: {},
        expectedScope: { kind: 'platform' },
    },
    {
        id: 'audit.list',
        requiredPermissions: ['audit:read'],
        scope: 'platform',
        risk: 'read',
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        boundary: 'checked',
        args: {},
        expectedScope: { kind: 'platform' },
    },
    {
        id: 'deployments.trigger',
        requiredPermissions: ['deployment:create', 'service:deploy'],
        scope: 'service',
        risk: 'write',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'delegated',
        args: { serviceId: SERVICE_ID },
    },
    {
        id: 'deployments.rollback',
        requiredPermissions: ['deployment:rollback'],
        scope: 'project',
        risk: 'destructive',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'checked',
        args: {
            deploymentId: DEPLOYMENT_ID,
            targetDeploymentId: TARGET_DEPLOYMENT_ID,
            projectId: PROJECT_A,
        },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.scale',
        requiredPermissions: ['service:deploy'],
        scope: 'service',
        risk: 'write',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'delegated',
        args: { serviceId: SERVICE_ID, replicas: 2 },
    },
    {
        id: 'deployments.cancel',
        requiredPermissions: ['deployment:cancel'],
        scope: 'project',
        risk: 'write',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'checked',
        args: { deploymentId: DEPLOYMENT_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.retry',
        requiredPermissions: ['deployment:create'],
        scope: 'project',
        risk: 'write',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'checked',
        args: { deploymentId: DEPLOYMENT_ID, projectId: PROJECT_A },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'deployments.promote',
        requiredPermissions: ['deployment:promote'],
        scope: 'project',
        risk: 'destructive',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'checked',
        args: {
            deploymentId: DEPLOYMENT_ID,
            environmentId: ENVIRONMENT_ID,
            projectId: PROJECT_A,
        },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
    {
        id: 'releaseSets.create',
        requiredPermissions: ['deployment:create'],
        scope: 'project',
        risk: 'write',
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
        boundary: 'checked',
        args: {
            serviceIds: [SERVICE_ID],
            environment: 'production',
            projectId: PROJECT_A,
        },
        expectedScope: { kind: 'project', id: PROJECT_A },
    },
]

function capabilityOf(id: string): CapabilityDefinition {
    const capability = builtinCapabilities.find((item) => item.id === id)
    if (capability === undefined) throw new Error(`missing capability ${id}`)
    return capability
}

function ownerSession(id = 'user-1'): UserSession {
    return {
        session: { id: `session-${id}` },
        user: { id, role: 'owner' },
    } as unknown as UserSession
}

function apiKeySession(input: {
    readonly id?: string
    readonly role?: string
    readonly projectId: string
    readonly permissions: readonly Permission[]
}): UserSession {
    const role = input.role ?? 'viewer'
    return {
        session: { id: 'session-api-key' },
        user: {
            id: input.id ?? 'user-key',
            role,
            credential: {
                role,
                scope: { type: 'project', projectId: input.projectId },
                permissions: input.permissions,
            },
        },
    } as unknown as UserSession
}

function recordingAuthz(
    decide: (
        query: AuthzQuery,
        callNumber: number
    ) => Effect.Effect<void, unknown> = () => Effect.void
): { authz: AuthzShape; calls: AuthzQuery[] } {
    const calls: AuthzQuery[] = []
    const authz = {
        check: () => Effect.die(new Error('check not used')),
        require: (query: AuthzQuery) =>
            Effect.suspend(() => {
                calls.push(query)
                return decide(query, calls.length)
            }),
        explain: () => Effect.die(new Error('explain not used')),
    } as unknown as AuthzShape
    return { authz, calls }
}

function harness(
    capabilities: readonly CapabilityDefinition[],
    options: { readonly authz: AuthzShape; readonly now?: () => number }
) {
    const now = options.now ?? (() => 1_000)
    const registry = new CapabilityRegistry.live(capabilities)
    const audit = new CapabilityAuditService.live({
        now,
        log: () => undefined,
    })
    const planStore = new CapabilityPlanStore.live({ now, ttlMs: 300_000 })
    const validator = new CapabilityValidatorService.live()
    const authorization = new CapabilityAuthorizationService.live()
    const agentAuthorization = new AgentAuthorization.live()
    const dispatcher = new CapabilityDispatcherService.live()
    const clients = {} as unknown as Context.Service.Shape<
        typeof AgentClients
    >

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
                Effect.provideService(Authz, options.authz),
                Effect.provideService(AgentClients, clients)
            )

    return {
        audit,
        planStore,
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

const invokeContext = (
    input: CapabilityInvokeContext['input'],
    overrides: Partial<Omit<CapabilityInvokeContext, 'input'>> = {}
): CapabilityInvokeContext => ({
    input,
    session: ownerSession(),
    organizationId: 'org-1',
    ...overrides,
})

function syntheticCapability(input: {
    readonly id: string
    readonly scope: CapabilityScope
    readonly requiredPermissions: readonly Permission[]
    readonly schema: z.ZodType
    readonly execute: CapabilityDefinition['execute']
}): CapabilityDefinition {
    const output = z.object({ ok: z.boolean() })
    return {
        id: input.id,
        name: `Synthetic ${input.id}`,
        description: 'Synthetic capability for authorization boundary tests.',
        domain: 'deployment',
        category: 'inspection',
        keywords: ['test'],
        input: input.schema,
        output,
        inputSchema: jsonSchemaOf(input.schema, 'input'),
        outputSchema: jsonSchemaOf(output, 'output'),
        requiredPermissions: input.requiredPermissions,
        scope: input.scope,
        risk: 'read',
        sideEffects: 'None',
        constraints: ['Test only.'],
        requiresConfirmation: false,
        confirmationTtlSeconds: null,
        execute: input.execute,
    }
}

describe('builtin capability authorization inventory', () => {
    it('keeps exactly the expected 30 capability ids', () => {
        expect(builtinCapabilities).toHaveLength(30)
        expect(INVENTORY).toHaveLength(30)
        expect(new Set(INVENTORY.map((row) => row.id)).size).toBe(30)
        expect(
            builtinCapabilities.map((capability) => capability.id).sort()
        ).toEqual(INVENTORY.map((row) => row.id).sort())
    })

    for (const row of INVENTORY) {
        it(`matches metadata and ${row.boundary} boundary for ${row.id}`, async () => {
            const capability = capabilityOf(row.id)
            expect(capability.requiredPermissions).toEqual(
                row.requiredPermissions
            )
            expect(capability.scope).toBe(row.scope)
            expect(capability.risk).toBe(row.risk)
            expect(capability.requiresConfirmation).toBe(
                row.requiresConfirmation
            )
            expect(capability.confirmationTtlSeconds).toBe(
                row.confirmationTtlSeconds
            )
            if (row.requiresConfirmation) {
                expect(capability.confirmationTtlSeconds).toBe(300)
            } else {
                expect(capability.confirmationTtlSeconds).toBeNull()
            }

            const execute = vi.fn(() => Effect.succeed({ ok: true }))
            const fake = recordingAuthz()
            const h = harness([{ ...capability, execute }], {
                authz: fake.authz,
            })
            const baseInput = {
                capabilityId: row.id,
                arguments: row.args,
            }
            if (row.requiresConfirmation) {
                const plan = await h.invoke(invokeContext(baseInput))
                expect(plan.status).toBe('plan')
                if (plan.status !== 'plan')
                    throw new Error('expected plan output')
                expect(plan.requiredPermissions).toEqual(
                    row.requiredPermissions
                )
                expect(execute).not.toHaveBeenCalled()

                const completed = await h.invoke(
                    invokeContext({
                        ...baseInput,
                        approve: true,
                        planHash: plan.planHash,
                    })
                )
                expect(completed.status).toBe('completed')
                expect(execute).toHaveBeenCalledTimes(1)
            } else {
                const completed = await h.invoke(invokeContext(baseInput))
                expect(completed.status).toBe('completed')
                expect(execute).toHaveBeenCalledTimes(1)
            }

            if (row.boundary === 'checked') {
                const expectedScope = row.expectedScope
                if (expectedScope === undefined)
                    throw new Error('checked row needs expected scope')
                const repeated = row.requiresConfirmation ? 3 : 1
                expect(fake.calls.map((call) => call.permission)).toEqual(
                    Array.from(
                        { length: repeated },
                        () => row.requiredPermissions
                    ).flat()
                )
                expect(
                    fake.calls.every(
                        (call) => call.scope.kind === expectedScope.kind
                    )
                ).toBe(true)
                expect(
                    fake.calls.every(
                        (call) =>
                            call.scope.kind === expectedScope.kind &&
                            call.scope.id === expectedScope.id
                    )
                ).toBe(true)
                expect(
                    fake.calls.every((call) => call.actor.id === 'user-1')
                ).toBe(true)

                const deniedAuthz = recordingAuthz((query) =>
                    Effect.fail(
                        new AuthzDenied(
                            query.permission,
                            query.scope,
                            'not granted'
                        )
                    )
                )
                const deniedExecute = vi.fn(() => Effect.succeed({ ok: true }))
                const deniedHarness = harness(
                    [{ ...capability, execute: deniedExecute }],
                    { authz: deniedAuthz.authz }
                )
                const failure = await deniedHarness.failureOf(
                    invokeContext(baseInput)
                )
                expect(failure).toBeInstanceOf(AuthzDenied)
                expect(deniedExecute).not.toHaveBeenCalled()
                expect(deniedAuthz.calls.length).toBeGreaterThan(0)
            } else {
                // Delegated: the boundary does not call Authz. The owning
                // domain service (represented by the execute spy here) is
                // relied upon to resolve the resource and enforce the same
                // permission and credential ceiling.
                expect(fake.calls).toEqual([])
            }
        })
    }

    it('checks service-scoped capabilities only when a projectId hint is supplied', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz()
        const capability = { ...capabilityOf('services.get'), execute }
        const h = harness([capability], { authz: fake.authz })

        await h.invoke(
            invokeContext({
                capabilityId: 'services.get',
                arguments: { serviceId: SERVICE_ID },
            })
        )
        expect(fake.calls).toEqual([])
        expect(execute).toHaveBeenCalledTimes(1)

        await h.invoke(
            invokeContext({
                capabilityId: 'services.get',
                arguments: { serviceId: SERVICE_ID, projectId: PROJECT_A },
            })
        )
        expect(fake.calls.map((call) => call.permission)).toEqual([
            'service:read',
        ])
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_A,
        })
        expect(execute).toHaveBeenCalledTimes(2)
    })

    it('delegates databases.backups without a projectId hint to the runtime handler and checks with one', async () => {
        const execute = vi.fn(() => Effect.succeed({ data: [] }))
        const fake = recordingAuthz()
        const h = harness([{ ...capabilityOf('databases.backups'), execute }], {
            authz: fake.authz,
        })

        await h.invoke(
            invokeContext({
                capabilityId: 'databases.backups',
                arguments: { databaseId: DATABASE_ID },
            })
        )
        expect(fake.calls).toEqual([])
        expect(execute).toHaveBeenCalledTimes(1)

        await h.invoke(
            invokeContext({
                capabilityId: 'databases.backups',
                arguments: { databaseId: DATABASE_ID, projectId: PROJECT_A },
            })
        )
        expect(fake.calls.map((call) => call.permission)).toEqual([
            'project:read',
        ])
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_A,
        })
        expect(execute).toHaveBeenCalledTimes(2)
    })

    it('checks a service-scoped write with a projectId hint and delegates without one', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz()
        const capability = { ...capabilityOf('deployments.scale'), execute }
        const h = harness([capability], { authz: fake.authz })
        const args = { serviceId: SERVICE_ID, replicas: 2 }

        const delegatedPlan = await h.invoke(
            invokeContext({
                capabilityId: 'deployments.scale',
                arguments: args,
            })
        )
        if (delegatedPlan.status !== 'plan')
            throw new Error('expected plan output')
        await h.invoke(
            invokeContext({
                capabilityId: 'deployments.scale',
                arguments: args,
                approve: true,
                planHash: delegatedPlan.planHash,
            })
        )
        expect(fake.calls).toEqual([])
        expect(execute).toHaveBeenCalledTimes(1)

        const hintedArgs = { ...args, projectId: PROJECT_A }
        const hintedPlan = await h.invoke(
            invokeContext({
                capabilityId: 'deployments.scale',
                arguments: hintedArgs,
            })
        )
        if (hintedPlan.status !== 'plan')
            throw new Error('expected plan output')
        await h.invoke(
            invokeContext({
                capabilityId: 'deployments.scale',
                arguments: hintedArgs,
                approve: true,
                planHash: hintedPlan.planHash,
            })
        )
        expect(fake.calls.map((call) => call.permission)).toEqual([
            'service:deploy',
            'service:deploy',
            'service:deploy',
        ])
        expect(fake.calls.every((call) => call.scope.kind === 'project')).toBe(
            true
        )
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_A,
        })
        expect(execute).toHaveBeenCalledTimes(2)
    })

    it('delegates a project-list caller with no projectId to the owning domain service', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz()
        const h = harness([{ ...capabilityOf('projects.list'), execute }], {
            authz: fake.authz,
        })
        const completed = await h.invoke(
            invokeContext({ capabilityId: 'projects.list', arguments: {} })
        )
        expect(completed.status).toBe('completed')
        expect(fake.calls).toEqual([])
        expect(execute).toHaveBeenCalledTimes(1)
    })

    it('delegates environment-scoped synthetic capabilities without a project hint and checks with one', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz()
        const capability = syntheticCapability({
            id: 'test.environment',
            scope: 'environment',
            requiredPermissions: ['deployment:read'],
            schema: z.object({
                environmentId: z.string().optional(),
                projectId: z.string().optional(),
            }),
            execute,
        })
        const h = harness([capability], { authz: fake.authz })

        await h.invoke(
            invokeContext({
                capabilityId: 'test.environment',
                arguments: { environmentId: ENVIRONMENT_ID },
            })
        )
        expect(fake.calls).toEqual([])
        expect(execute).toHaveBeenCalledTimes(1)

        await h.invoke(
            invokeContext({
                capabilityId: 'test.environment',
                arguments: {
                    environmentId: ENVIRONMENT_ID,
                    projectId: PROJECT_A,
                },
            })
        )
        expect(fake.calls.map((call) => call.permission)).toEqual([
            'deployment:read',
        ])
        expect(fake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_A,
        })
        expect(execute).toHaveBeenCalledTimes(2)
    })

    it('checks platform scope and lets a projectId hint override the declared scope', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz()
        const h = harness([{ ...capabilityOf('fleet.nodes'), execute }], {
            authz: fake.authz,
        })
        await h.invoke(
            invokeContext({ capabilityId: 'fleet.nodes', arguments: {} })
        )
        expect(fake.calls.map((call) => call.permission)).toEqual(['node:read'])
        expect(fake.calls[0]?.scope).toEqual({ kind: 'platform' })

        const authz = new CapabilityAuthorizationService.live()
        const agentAuthorization = new AgentAuthorization.live()
        const overrideFake = recordingAuthz()
        await Effect.runPromise(
            authz
                .authorize({
                    capability: capabilityOf('fleet.nodes'),
                    session: ownerSession(),
                    args: { projectId: PROJECT_A },
                })
                .pipe(
                    Effect.provideService(
                        AgentAuthorization,
                        agentAuthorization
                    ),
                    Effect.provideService(Authz, overrideFake.authz)
                )
        )
        expect(overrideFake.calls.map((call) => call.permission)).toEqual([
            'node:read',
        ])
        expect(overrideFake.calls[0]?.scope).toEqual({
            kind: 'project',
            id: PROJECT_A,
        })
    })

    it('enforces the API-key credential ceiling through the production access policy', async () => {
        const allPermissions: readonly Permission[] = [
            'project:read',
            'deployment:read',
            'deployment:create',
            'deployment:rollback',
            'service:deploy',
            'service:read',
        ]
        const storeCalls: { readonly scope: AuthzQuery['scope'] }[] = []
        const store: PermissionStore = {
            capabilities: (_actor, scope) => {
                storeCalls.push({ scope })
                return Effect.succeed({
                    permissions:
                        scope.kind === 'platform' ||
                        (scope.kind === 'project' && scope.id !== undefined)
                            ? allPermissions
                            : [],
                    sources: ['test permission store'],
                })
            },
        }
        const authz = new Authz.live(actorCeilingStore(store))
        const readExecute = vi.fn(() => Effect.succeed({ ok: true }))
        const writeExecute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = harness(
            [
                { ...capabilityOf('projects.get'), execute: readExecute },
                {
                    ...capabilityOf('deployments.rollback'),
                    execute: writeExecute,
                },
            ],
            { authz }
        )

        const key = apiKeySession({
            role: 'viewer',
            projectId: PROJECT_A,
            permissions: ['project:read', 'deployment:read'],
        })
        const read = await h.invoke(
            invokeContext(
                {
                    capabilityId: 'projects.get',
                    arguments: { projectId: PROJECT_A },
                },
                { session: key }
            )
        )
        expect(read.status).toBe('completed')
        expect(readExecute).toHaveBeenCalledTimes(1)

        const write = await h.failureOf(
            invokeContext(
                {
                    capabilityId: 'deployments.rollback',
                    arguments: {
                        deploymentId: DEPLOYMENT_ID,
                        targetDeploymentId: TARGET_DEPLOYMENT_ID,
                        projectId: PROJECT_A,
                    },
                },
                { session: key }
            )
        )
        expect(write).toBeInstanceOf(AuthzDenied)
        expect(writeExecute).not.toHaveBeenCalled()
        expect(storeCalls.length).toBeGreaterThan(0)
    })

    it('denies a project-scoped key outside its project, allows inside, and delegates missing hints', async () => {
        const allPermissions: readonly Permission[] = [
            'project:read',
            'deployment:read',
        ]
        const storeCalls: { readonly scope: AuthzQuery['scope'] }[] = []
        const store: PermissionStore = {
            capabilities: (_actor, scope) => {
                storeCalls.push({ scope })
                return Effect.succeed({
                    permissions:
                        scope.kind === 'project' && scope.id !== undefined
                            ? allPermissions
                            : [],
                    sources: ['test project store'],
                })
            },
        }
        const authz = new Authz.live(actorCeilingStore(store))
        const projectExecute = vi.fn(() => Effect.succeed({ ok: true }))
        const listExecute = vi.fn(() => Effect.succeed({ ok: true }))
        const serviceExecute = vi.fn(() => Effect.succeed({ ok: true }))
        const h = harness(
            [
                { ...capabilityOf('projects.get'), execute: projectExecute },
                { ...capabilityOf('projects.list'), execute: listExecute },
                { ...capabilityOf('services.get'), execute: serviceExecute },
            ],
            { authz }
        )
        const key = apiKeySession({
            projectId: PROJECT_A,
            permissions: ['project:read'],
        })

        const allowed = await h.invoke(
            invokeContext(
                {
                    capabilityId: 'projects.get',
                    arguments: { projectId: PROJECT_A },
                },
                { session: key }
            )
        )
        expect(allowed.status).toBe('completed')
        expect(projectExecute).toHaveBeenCalledTimes(1)

        const outside = await h.failureOf(
            invokeContext(
                {
                    capabilityId: 'projects.get',
                    arguments: { projectId: PROJECT_B },
                },
                { session: key }
            )
        )
        expect(outside).toBeInstanceOf(AuthzDenied)
        expect(projectExecute).toHaveBeenCalledTimes(1)

        const callsBeforeMissingHint = storeCalls.length
        const list = await h.invoke(
            invokeContext(
                { capabilityId: 'projects.list', arguments: {} },
                { session: key }
            )
        )
        expect(list.status).toBe('completed')
        expect(listExecute).toHaveBeenCalledTimes(1)
        expect(storeCalls.length).toBe(callsBeforeMissingHint)

        const service = await h.invoke(
            invokeContext(
                {
                    capabilityId: 'services.get',
                    arguments: { serviceId: SERVICE_ID },
                },
                { session: key }
            )
        )
        expect(service.status).toBe('completed')
        expect(serviceExecute).toHaveBeenCalledTimes(1)
        expect(storeCalls.length).toBe(callsBeforeMissingHint)
    })

    it('re-checks authorization after claiming a plan and refuses execution when permission was revoked', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz((query, callNumber) =>
            callNumber === 3
                ? Effect.fail(
                      new AuthzDenied(
                          query.permission,
                          query.scope,
                          'revoked after planning'
                      )
                  )
                : Effect.void
        )
        const h = harness(
            [{ ...capabilityOf('deployments.cancel'), execute }],
            { authz: fake.authz }
        )
        const args = { deploymentId: DEPLOYMENT_ID, projectId: PROJECT_A }
        const plan = await h.invoke(
            invokeContext({
                capabilityId: 'deployments.cancel',
                arguments: args,
            })
        )
        if (plan.status !== 'plan') throw new Error('expected plan output')

        const failure = await h.failureOf(
            invokeContext({
                capabilityId: 'deployments.cancel',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(failure).toBeInstanceOf(AuthzDenied)
        expect(execute).not.toHaveBeenCalled()
        expect(fake.calls).toHaveLength(3)
        expect(h.audit.list()).toContainEqual(
            expect.objectContaining({
                outcome: 'denied',
                planHash: plan.planHash,
                target: {
                    projectId: PROJECT_A,
                    deploymentId: DEPLOYMENT_ID,
                },
            })
        )

        const replay = await h.failureOf(
            invokeContext({
                capabilityId: 'deployments.cancel',
                arguments: args,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(replay).toBeInstanceOf(PlanReplay)
        expect(execute).not.toHaveBeenCalled()
    })

    it('rejects an unknown capability without calling the domain implementation', async () => {
        const execute = vi.fn(() => Effect.succeed({ ok: true }))
        const fake = recordingAuthz()
        const h = harness([{ ...capabilityOf('projects.get'), execute }], {
            authz: fake.authz,
        })
        const failure = await h.failureOf(
            invokeContext({
                capabilityId: 'unknown.capability',
                arguments: {},
            })
        )
        expect(failure).toBeInstanceOf(CapabilityNotFound)
        expect(execute).not.toHaveBeenCalled()
        expect(fake.calls).toEqual([])
    })
})
