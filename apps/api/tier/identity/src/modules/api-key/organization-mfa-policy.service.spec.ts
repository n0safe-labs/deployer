import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'

import { authMfaPolicy } from '@deployer/schema/global/identity/mfa-policy'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    SecurityPolicyForbidden,
    SecurityPolicyInvalid,
} from './security-policy.errors'
import { SecurityPolicyService } from './security-policy.service'

type PolicyRow = typeof authMfaPolicy.$inferSelect
type MemberRole = 'owner' | 'admin' | 'member' | 'viewer'

/** Pull bound parameter strings (drizzle Param chunks) out of a SQL condition (tests only). */
function conditionValues(condition: unknown, acc: string[] = []): string[] {
    if (condition === null || typeof condition !== 'object') return acc
    const node = condition as {
        constructor?: { name?: string }
        queryChunks?: unknown[]
        value?: unknown
    }
    if (Array.isArray(node.queryChunks)) {
        for (const chunk of node.queryChunks) conditionValues(chunk, acc)
    }
    if (node.constructor?.name === 'Param' && typeof node.value === 'string') {
        acc.push(node.value)
    }
    return acc
}

function policyRow(overrides: Partial<PolicyRow> = {}): PolicyRow {
    return {
        id: 'platform',
        organizationId: null,
        enabled: true,
        factor: 'totp',
        roles: [],
        projects: [],
        updatedBy: 'platform-actor',
        updatedAt: new Date('2026-12-10T12:00:00.000Z'),
        ...overrides,
    }
}

function orgRow(
    organizationId: string,
    overrides: Partial<PolicyRow> = {}
): PolicyRow {
    return policyRow({
        id: `org:${organizationId}`,
        organizationId,
        updatedBy: 'member-actor',
        ...overrides,
    })
}

interface FakeDbOptions {
    readonly members?: Record<string, MemberRole>
    readonly policies?: readonly PolicyRow[]
}

function makeDb(options: FakeDbOptions = {}) {
    const stored = new Map<string, PolicyRow>()
    for (const row of options.policies ?? []) stored.set(row.id, row)
    const inserted: Record<string, unknown>[] = []
    const deleted: string[] = []
    const members = options.members ?? {}

    const db = {
        select: vi.fn(() => ({
            from: (table: unknown) => ({
                where: (condition: unknown) => ({
                    limit: () => {
                        const values = conditionValues(condition)
                        if (table === organizationMember) {
                            const [organizationId, userId] = values
                            const role =
                                members[
                                    `${organizationId ?? ''}:${userId ?? ''}`
                                ]
                            return Promise.resolve(
                                role === undefined ? [] : [{ role }]
                            )
                        }
                        if (table === authMfaPolicy) {
                            const key = values[0]
                            if (key === 'platform') {
                                const row = stored.get('platform')
                                return Promise.resolve(row ? [row] : [])
                            }
                            const row = [...stored.values()].find(
                                (entry) => entry.organizationId === key
                            )
                            return Promise.resolve(row ? [row] : [])
                        }
                        return Promise.resolve([])
                    },
                }),
            }),
        })),
        insert: vi.fn(() => ({
            values: (values: Record<string, unknown>) => ({
                onConflictDoUpdate: ({
                    set,
                }: {
                    set: Record<string, unknown>
                }) => ({
                    returning: () => {
                        const id = String(values.id)
                        const existing = stored.get(id)
                        const merged = {
                            ...(existing ?? {}),
                            ...values,
                            ...set,
                            updatedAt: new Date('2026-12-16T12:00:00.000Z'),
                        } as PolicyRow
                        stored.set(id, merged)
                        inserted.push(values)
                        return Promise.resolve([merged])
                    },
                }),
            }),
        })),
        delete: vi.fn(() => ({
            where: (condition: unknown) => {
                const key = conditionValues(condition)[0]
                for (const [id, row] of stored) {
                    if (row.organizationId === key) stored.delete(id)
                }
                deleted.push(key ?? '')
                return Promise.resolve()
            },
        })),
    }
    return { db, stored, inserted, deleted }
}

interface RunOptions {
    readonly actorId?: string
    readonly actorRole?: string
    readonly audit?: { readonly record: ReturnType<typeof vi.fn> }
}

function provide<A, E>(
    effect: Effect.Effect<A, E, unknown>,
    db: ReturnType<typeof makeDb>['db'],
    options: RunOptions = {}
) {
    const audit = options.audit ?? { record: vi.fn(() => Effect.void) }
    return Effect.runPromise(
        (effect as Effect.Effect<A, E>).pipe(
            Effect.provideService(DatabasePort, { db } as never),
            Effect.provideService(
                CurrentActor,
                Actor.user(
                    options.actorId ?? 'actor-1',
                    options.actorRole ?? 'user'
                )
            ),
            Effect.provideService(Correlation, { id: 'test' }),
            Effect.provideService(HttpRequest, systemRequest),
            Effect.provideService(AuditService, audit as never)
        )
    )
}

function flip<A, E>(
    effect: Effect.Effect<A, E, unknown>,
    db: ReturnType<typeof makeDb>['db'],
    options: RunOptions = {}
) {
    const audit = options.audit ?? { record: vi.fn(() => Effect.void) }
    return Effect.runPromise(
        Effect.flip(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provideService(DatabasePort, { db } as never),
                Effect.provideService(
                    CurrentActor,
                    Actor.user(
                        options.actorId ?? 'actor-1',
                        options.actorRole ?? 'user'
                    )
                ),
                Effect.provideService(Correlation, { id: 'test' }),
                Effect.provideService(HttpRequest, systemRequest),
                Effect.provideService(AuditService, audit as never)
            )
        )
    )
}

const updateInput = {
    enabled: true,
    factor: 'passkey' as const,
    roles: ['admin'],
    projects: ['p1'],
}

describe('SecurityPolicyService organization MFA policy', () => {
    const service = new SecurityPolicyService.live()

    it('returns honest null rows and disabled effective defaults when absent', async () => {
        const { db } = makeDb({
            members: { 'org-a:actor-1': 'owner' },
        })

        const view = await provide(
            service.getOrganizationMfaPolicy('org-a'),
            db
        )

        expect(view).toEqual({
            organizationId: 'org-a',
            platform: null,
            organization: null,
            effective: {
                enabled: false,
                factor: 'either',
                roles: [],
                projects: [],
                updatedAt: null,
                updatedBy: null,
            },
        })
    })

    it('merges the platform floor with the organization override', async () => {
        const platform = policyRow({
            enabled: true,
            factor: 'totp',
            roles: ['admin'],
            projects: ['p1'],
        })
        const organization = orgRow('org-a', {
            enabled: true,
            factor: 'either',
            roles: ['owner'],
            projects: [],
        })
        const { db } = makeDb({
            members: { 'org-a:actor-1': 'admin' },
            policies: [platform, organization],
        })

        const view = await provide(
            service.getOrganizationMfaPolicy('org-a'),
            db
        )

        expect(view.platform).toMatchObject({ enabled: true, factor: 'totp' })
        expect(view.organization).toMatchObject({
            enabled: true,
            factor: 'either',
        })
        expect(view.effective).toMatchObject({
            enabled: true,
            factor: 'totp',
            roles: ['admin', 'owner'],
            projects: [],
        })
    })

    it('refuses a non-member and a member of another organization with typed cross-organization reason', async () => {
        const { db } = makeDb({
            members: { 'org-a:actor-1': 'owner' },
        })

        for (const target of ['org-b', 'org-a-other']) {
            const outcome = await flip(
                service.getOrganizationMfaPolicy(target),
                db
            )
            expect(outcome).toBeInstanceOf(SecurityPolicyForbidden)
            expect(outcome).toMatchObject({ kind: 'forbidden' })
            expect((outcome as SecurityPolicyForbidden).reason).toMatch(
                /cross-organization/
            )
            expect((outcome as SecurityPolicyForbidden).organizationId).toBe(
                target
            )
        }

        const writeOutcome = await flip(
            service.updateOrganizationMfaPolicy(
                'org-b',
                updateInput,
                'actor-1'
            ),
            db
        )
        expect(writeOutcome).toBeInstanceOf(SecurityPolicyForbidden)
        expect((writeOutcome as SecurityPolicyForbidden).reason).toMatch(
            /cross-organization/
        )
    })

    it('refuses an organization member with an insufficient role', async () => {
        const { db } = makeDb({
            members: {
                'org-a:actor-1': 'member',
                'org-a:actor-2': 'viewer',
            },
        })

        for (const actorId of ['actor-1', 'actor-2']) {
            const outcome = await flip(
                service.updateOrganizationMfaPolicy(
                    'org-a',
                    updateInput,
                    actorId
                ),
                db,
                { actorId }
            )
            expect(outcome).toBeInstanceOf(SecurityPolicyForbidden)
            expect((outcome as SecurityPolicyForbidden).reason).toMatch(
                /insufficient organization role/
            )
        }
    })

    it('lets an owner or admin save an override and audits it', async () => {
        const audit = { record: vi.fn(() => Effect.void) }
        const { db, inserted, stored } = makeDb({
            members: { 'org-a:actor-1': 'admin' },
            policies: [
                policyRow({
                    enabled: true,
                    factor: 'totp',
                    roles: ['admin'],
                    projects: ['p1'],
                }),
            ],
        })

        const view = await provide(
            service.updateOrganizationMfaPolicy(
                'org-a',
                updateInput,
                'actor-1'
            ),
            db,
            { audit }
        )

        expect(inserted[0]).toMatchObject({
            id: 'org:org-a',
            organizationId: 'org-a',
            enabled: true,
            factor: 'passkey',
            roles: ['admin'],
            projects: ['p1'],
            updatedBy: 'actor-1',
        })
        expect(stored.get('org:org-a')?.organizationId).toBe('org-a')
        expect(view).toMatchObject({
            organizationId: 'org-a',
            effective: {
                enabled: true,
                factor: 'passkey',
                roles: ['admin'],
                projects: ['p1'],
            },
        })
        expect(audit.record).toHaveBeenCalledWith({
            action: 'organization-mfa-policy-updated',
            actorId: 'actor-1',
            targetId: 'org-a',
            detail: {
                organizationId: 'org-a',
                enabled: true,
                factor: 'passkey',
                roles: ['admin'],
                projects: ['p1'],
            },
        })
    })

    it('rejects a weakening update with a typed validation error naming the platform floor', async () => {
        const audit = { record: vi.fn(() => Effect.void) }
        const { db, inserted, stored } = makeDb({
            members: { 'org-a:actor-1': 'owner' },
            policies: [
                policyRow({
                    enabled: true,
                    factor: 'passkey',
                    roles: ['admin'],
                    projects: ['p1'],
                }),
            ],
        })

        const weakerFactor = await flip(
            service.updateOrganizationMfaPolicy(
                'org-a',
                {
                    enabled: true,
                    factor: 'either',
                    roles: [],
                    projects: [],
                },
                'actor-1'
            ),
            db,
            { audit }
        )
        expect(weakerFactor).toBeInstanceOf(SecurityPolicyInvalid)
        expect((weakerFactor as SecurityPolicyInvalid).reason).toMatch(
            /platform floor/
        )

        const disabled = await flip(
            service.updateOrganizationMfaPolicy(
                'org-a',
                {
                    enabled: false,
                    factor: 'passkey',
                    roles: [],
                    projects: [],
                },
                'actor-1'
            ),
            db,
            { audit }
        )
        expect(disabled).toBeInstanceOf(SecurityPolicyInvalid)
        expect((disabled as SecurityPolicyInvalid).reason).toMatch(
            /platform floor/
        )

        const narrowerRoles = await flip(
            service.updateOrganizationMfaPolicy(
                'org-a',
                {
                    enabled: true,
                    factor: 'passkey',
                    roles: ['viewer'],
                    projects: [],
                },
                'actor-1'
            ),
            db,
            { audit }
        )
        expect(narrowerRoles).toBeInstanceOf(SecurityPolicyInvalid)
        expect((narrowerRoles as SecurityPolicyInvalid).reason).toMatch(
            /platform floor/
        )

        expect(inserted).toHaveLength(0)
        expect(stored.has('org:org-a')).toBe(false)
        expect(audit.record).not.toHaveBeenCalled()
    })

    it('rejects unknown platform roles before storing', async () => {
        const { db, inserted } = makeDb({
            members: { 'org-a:actor-1': 'owner' },
            policies: [policyRow({ enabled: false })],
        })

        const outcome = await flip(
            service.updateOrganizationMfaPolicy(
                'org-a',
                { ...updateInput, roles: ['not-a-platform-role'] },
                'actor-1'
            ),
            db
        )
        expect(outcome).toBeInstanceOf(SecurityPolicyInvalid)
        expect((outcome as SecurityPolicyInvalid).reason).toMatch(
            /not a platform role/
        )
        expect(inserted).toHaveLength(0)
    })

    it('clears the override and audits the previous policy', async () => {
        const audit = { record: vi.fn(() => Effect.void) }
        const platform = policyRow({ enabled: true, factor: 'totp' })
        const organization = orgRow('org-a', {
            enabled: true,
            factor: 'passkey',
            roles: ['owner'],
            projects: ['p1'],
        })
        const { db, deleted, stored } = makeDb({
            members: { 'org-a:actor-1': 'owner' },
            policies: [platform, organization],
        })

        const view = await provide(
            service.clearOrganizationMfaPolicy('org-a'),
            db,
            { audit }
        )

        expect(deleted).toEqual(['org-a'])
        expect(stored.has('org:org-a')).toBe(false)
        expect(view).toMatchObject({
            organizationId: 'org-a',
            organization: null,
            platform: { enabled: true, factor: 'totp' },
            effective: {
                enabled: true,
                factor: 'totp',
                roles: [],
                projects: [],
            },
        })
        expect(audit.record).toHaveBeenCalledWith({
            action: 'organization-mfa-policy-cleared',
            actorId: 'actor-1',
            targetId: 'org-a',
            detail: {
                organizationId: 'org-a',
                enabled: true,
                factor: 'passkey',
                roles: ['owner'],
                projects: ['p1'],
            },
        })
    })

    it('refuses clear for a non-member without deleting', async () => {
        const { db, deleted, stored } = makeDb({
            members: { 'org-a:actor-1': 'owner' },
            policies: [orgRow('org-b')],
        })

        const outcome = await flip(
            service.clearOrganizationMfaPolicy('org-b'),
            db
        )
        expect(outcome).toBeInstanceOf(SecurityPolicyForbidden)
        expect(deleted).toEqual([])
        expect(stored.has('org:org-b')).toBe(true)
    })
})
