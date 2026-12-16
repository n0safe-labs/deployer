import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Ambient,
} from '@n0safe-labs/effect-core'

import type {
    OrganizationRole,
    OrganizationRoleBindingScopeType,
} from '@deployer/identity-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    OrganizationConflict,
    OrganizationForbidden,
    OrganizationInvalid,
    OrganizationRoleBindingNotFound,
} from '../organization.errors'
import {
    OrganizationRoleBindingRepository,
    type CreateRoleBindingInput,
    type RoleBindingFilters,
    type RoleBindingRecord,
    type RoleBindingScopeTarget,
} from '../repositories/organization-role-binding.repository'
import { OrganizationRepository } from '../repositories/organization.repository'

import { OrganizationRoleBindingService } from './organization-role-binding.service'

type FakeState = {
    memberships: Map<string, Map<string, OrganizationRole>>
    bindings: Map<string, RoleBindingRecord>
    targets: Map<string, RoleBindingScopeTarget>
    groups: Map<string, string[]>
    nextId: number
}

function targetOf(
    organizationId: string,
    scopeType: Exclude<OrganizationRoleBindingScopeType, 'organization'>,
    scopeId: string
): RoleBindingScopeTarget | null {
    if (organizationId === 'org-1') {
        if (scopeType === 'project' && scopeId === 'p-1') {
            return { scopeType, scopeId, projectId: 'p-1' }
        }
        if (scopeType === 'environment' && scopeId === 'e-1') {
            return { scopeType, scopeId, projectId: 'p-1' }
        }
        if (scopeType === 'service' && scopeId === 's-1') {
            return { scopeType, scopeId, projectId: 'p-1' }
        }
    }
    if (
        organizationId === 'org-2' &&
        scopeType === 'project' &&
        scopeId === 'p-2'
    ) {
        return { scopeType, scopeId, projectId: 'p-2' }
    }
    return null
}

class FakeRoleBindingRepository {
    constructor(readonly state: FakeState) {}

    list(organizationId: string, filters: RoleBindingFilters = {}) {
        const rows = [...this.state.bindings.values()].filter(
            (row) =>
                row.organizationId === organizationId &&
                (filters.subjectType === undefined ||
                    row.subjectType === filters.subjectType) &&
                (filters.subjectId === undefined ||
                    row.subjectId === filters.subjectId) &&
                (filters.scopeType === undefined ||
                    row.scopeType === filters.scopeType) &&
                (filters.scopeId === undefined ||
                    row.scopeId === filters.scopeId)
        )
        return Effect.succeed(rows)
    }

    findById(organizationId: string, id: string) {
        const row = this.state.bindings.get(id)
        if (row === undefined) return Effect.succeed(null)
        return Effect.succeed(
            row.organizationId === organizationId ? row : null
        )
    }

    findDuplicate(input: Omit<CreateRoleBindingInput, 'grantedBy'>) {
        for (const row of this.state.bindings.values()) {
            if (
                row.organizationId === input.organizationId &&
                row.subjectType === input.subjectType &&
                row.subjectId === input.subjectId &&
                row.role === input.role &&
                row.scopeType === input.scopeType &&
                row.scopeId === input.scopeId
            ) {
                return Effect.succeed(row)
            }
        }
        return Effect.succeed(null)
    }

    insert(input: CreateRoleBindingInput) {
        for (const row of this.state.bindings.values()) {
            if (
                row.organizationId === input.organizationId &&
                row.subjectType === input.subjectType &&
                row.subjectId === input.subjectId &&
                row.role === input.role &&
                row.scopeType === input.scopeType &&
                row.scopeId === input.scopeId
            ) {
                return Effect.succeed(null)
            }
        }
        const id = `binding-${String(this.state.nextId)}`
        this.state.nextId += 1
        const now = new Date('2026-12-15T12:00:00Z')
        const row: RoleBindingRecord = {
            id,
            organizationId: input.organizationId,
            subjectType: input.subjectType,
            subjectId: input.subjectId,
            role: input.role,
            scopeType: input.scopeType,
            scopeId: input.scopeId,
            grantedBy: input.grantedBy,
            createdAt: now,
            updatedAt: now,
        }
        this.state.bindings.set(id, row)
        return Effect.succeed(row)
    }

    delete(organizationId: string, id: string) {
        const row = this.state.bindings.get(id)
        if (row === undefined) return Effect.succeed(false)
        if (row.organizationId !== organizationId) {
            return Effect.succeed(false)
        }
        this.state.bindings.delete(id)
        return Effect.succeed(true)
    }

    groupIdsForUser(userId: string) {
        return Effect.succeed(this.state.groups.get(userId) ?? [])
    }

    scopeTarget(
        organizationId: string,
        scopeType: Exclude<OrganizationRoleBindingScopeType, 'organization'>,
        scopeId: string
    ) {
        return Effect.succeed(targetOf(organizationId, scopeType, scopeId))
    }
}

class FakeOrganizationRepository {
    constructor(readonly state: FakeState) {}

    membershipOf(organizationId: string, userId: string) {
        const role = this.state.memberships.get(organizationId)?.get(userId)
        return Effect.succeed(role === undefined ? null : { role })
    }
}

class FakeAudit {
    readonly events: Record<string, unknown>[] = []
    record(event: Record<string, unknown>) {
        this.events.push(event)
        return Effect.void
    }
}

const bindingSeed = (
    overrides: Partial<RoleBindingRecord> & { id: string }
): RoleBindingRecord => ({
    organizationId: 'org-1',
    subjectType: 'user',
    subjectId: 'u-member',
    role: 'viewer',
    scopeType: 'organization',
    scopeId: null,
    grantedBy: 'u-owner',
    createdAt: new Date('2026-12-15T10:00:00Z'),
    updatedAt: new Date('2026-12-15T10:00:00Z'),
    ...overrides,
})

describe('OrganizationRoleBindingService', () => {
    let state: FakeState
    let audit: FakeAudit
    let repository: FakeRoleBindingRepository
    let organizations: FakeOrganizationRepository

    beforeEach(() => {
        state = {
            memberships: new Map([
                [
                    'org-1',
                    new Map<string, OrganizationRole>([
                        ['u-owner', 'owner'],
                        ['u-admin', 'admin'],
                        ['u-member', 'member'],
                        ['u-viewer', 'viewer'],
                    ]),
                ],
                [
                    'org-2',
                    new Map<string, OrganizationRole>([['u-owner2', 'owner']]),
                ],
            ]),
            bindings: new Map(),
            targets: new Map(),
            groups: new Map([['u-member', ['g-1']]]),
            nextId: 1,
        }
        state.bindings.set(
            'b-owner',
            bindingSeed({
                id: 'b-owner',
                subjectId: 'u-viewer',
                role: 'owner',
            })
        )
        audit = new FakeAudit()
        repository = new FakeRoleBindingRepository(state)
        organizations = new FakeOrganizationRepository(state)
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            service: OrganizationRoleBindingService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | OrganizationRepository
            | OrganizationRoleBindingRepository
            | AuditService
        >
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const service = yield* OrganizationRoleBindingService
            return yield* use(service)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        OrganizationRoleBindingService,
                        new OrganizationRoleBindingService.live()
                    ),
                    Layer.succeed(
                        OrganizationRoleBindingRepository,
                        repository as never
                    ),
                    Layer.succeed(
                        OrganizationRepository,
                        organizations as never
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, audit as never)
                )
            )
        )

    const owner = Actor.user('u-owner', 'user', 'session-1')
    const admin = Actor.user('u-admin', 'user', 'session-1')
    const member = Actor.user('u-member', 'user', 'session-1')
    const outsider = Actor.user('u-outsider', 'user', 'session-1')
    const owner2 = Actor.user('u-owner2', 'user', 'session-2')

    it('lists bindings for members and refuses outsiders', async () => {
        const rows = await Effect.runPromise(
            run(member, (service) => service.list('org-1'))
        )
        expect(rows.map((row) => row.id)).toEqual(['b-owner'])

        const filtered = await Effect.runPromise(
            run(member, (service) =>
                service.list('org-1', { subjectId: 'u-viewer' })
            )
        )
        expect(filtered).toHaveLength(1)

        const refusal = await Effect.runPromise(
            Effect.flip(run(outsider, (service) => service.list('org-1')))
        )
        expect(refusal).toBeInstanceOf(OrganizationForbidden)
    })

    it('creates an org-wide binding as owner and records an audit event', async () => {
        const created = await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    subjectType: 'user',
                    subjectId: ' u-member ',
                    role: 'viewer',
                })
            )
        )
        expect(created).toMatchObject({
            organizationId: 'org-1',
            subjectType: 'user',
            subjectId: 'u-member',
            role: 'viewer',
            scopeType: 'organization',
            scopeId: null,
            grantedBy: 'u-owner',
        })
        expect(state.bindings.get(created.id)).toMatchObject({
            subjectId: 'u-member',
        })
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'role-assigned',
                actorId: 'u-owner',
                targetId: created.id,
                detail: expect.objectContaining({
                    organizationId: 'org-1',
                    subjectId: 'u-member',
                    role: 'viewer',
                }),
            }),
        ])
    })

    it('rejects a duplicate binding with a typed conflict', async () => {
        const refusal = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        subjectType: 'user',
                        subjectId: 'u-viewer',
                        role: 'owner',
                    })
                )
            )
        )
        expect(refusal).toBeInstanceOf(OrganizationConflict)
    })

    it('enforces the rank ceiling on grant and removal', async () => {
        const adminOwner = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) =>
                    service.create('org-1', {
                        subjectType: 'user',
                        subjectId: 'u-member',
                        role: 'owner',
                    })
                )
            )
        )
        expect(adminOwner).toBeInstanceOf(OrganizationForbidden)

        const adminAdmin = await Effect.runPromise(
            run(admin, (service) =>
                service.create('org-1', {
                    subjectType: 'user',
                    subjectId: 'u-member',
                    role: 'admin',
                })
            )
        )
        expect(adminAdmin.role).toBe('admin')
        // Isolate the remove assertion from the role-assigned audit event above.
        audit.events.length = 0

        const memberCreate = await Effect.runPromise(
            Effect.flip(
                run(member, (service) =>
                    service.create('org-1', {
                        subjectType: 'user',
                        subjectId: 'u-member',
                        role: 'viewer',
                    })
                )
            )
        )
        expect(memberCreate).toBeInstanceOf(OrganizationForbidden)

        const adminRemoveOwner = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.remove('org-1', 'b-owner'))
            )
        )
        expect(adminRemoveOwner).toBeInstanceOf(OrganizationForbidden)

        await Effect.runPromise(
            run(owner, (service) => service.remove('org-1', 'b-owner'))
        )
        expect(state.bindings.has('b-owner')).toBe(false)
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'role-unassigned',
                targetId: 'b-owner',
                detail: expect.objectContaining({ role: 'owner' }),
            }),
        ])
    })

    it('refuses removing a binding that does not exist in the organization', async () => {
        const refusal = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.remove('org-1', 'missing-binding')
                )
            )
        )
        expect(refusal).toBeInstanceOf(OrganizationRoleBindingNotFound)
    })

    it('denies cross-tenant creation, removal and effective access', async () => {
        const listOther = await Effect.runPromise(
            Effect.flip(run(owner, (service) => service.list('org-2')))
        )
        expect(listOther).toBeInstanceOf(OrganizationForbidden)

        const createOther = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-2', {
                        subjectType: 'user',
                        subjectId: 'u-owner2',
                        role: 'viewer',
                    })
                )
            )
        )
        expect(createOther).toBeInstanceOf(OrganizationForbidden)

        const otherBinding = await Effect.runPromise(
            run(owner2, (service) =>
                service.create('org-2', {
                    subjectType: 'user',
                    subjectId: 'u-owner2',
                    role: 'viewer',
                })
            )
        )
        const removeCross = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.remove('org-1', otherBinding.id)
                )
            )
        )
        // The row exists, but it belongs to org-2: org-1 scoped lookup sees nothing.
        expect(removeCross).toBeInstanceOf(OrganizationRoleBindingNotFound)

        const outsiderEffective = await Effect.runPromise(
            Effect.flip(run(outsider, (service) => service.effective('org-1')))
        )
        expect(outsiderEffective).toBeInstanceOf(OrganizationForbidden)
    })

    it('validates scope coherence and refuses targets from another organization', async () => {
        const incoherent = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        subjectType: 'user',
                        subjectId: 'u-member',
                        role: 'viewer',
                        scopeType: 'organization',
                        scopeId: 'p-1',
                    })
                )
            )
        )
        expect(incoherent).toBeInstanceOf(OrganizationInvalid)

        const missingScope = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        subjectType: 'user',
                        subjectId: 'u-member',
                        role: 'viewer',
                        scopeType: 'project',
                    })
                )
            )
        )
        expect(missingScope).toBeInstanceOf(OrganizationInvalid)

        const crossScope = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        subjectType: 'group',
                        subjectId: 'g-1',
                        role: 'member',
                        scopeType: 'project',
                        scopeId: 'p-2',
                    })
                )
            )
        )
        expect(crossScope).toBeInstanceOf(OrganizationForbidden)

        const scoped = await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    subjectType: 'group',
                    subjectId: 'g-1',
                    role: 'member',
                    scopeType: 'project',
                    scopeId: 'p-1',
                })
            )
        )
        expect(scoped).toMatchObject({
            scopeType: 'project',
            scopeId: 'p-1',
        })
    })

    it('resolves effective access for self, and for another subject only as admin+', async () => {
        const self = await Effect.runPromise(
            run(member, (service) => service.effective('org-1'))
        )
        expect(self).toMatchObject({
            organizationId: 'org-1',
            subjectId: 'u-member',
            role: 'member',
            scopeType: 'organization',
            scopeId: null,
        })

        const otherByMember = await Effect.runPromise(
            Effect.flip(
                run(member, (service) =>
                    service.effective('org-1', { subjectId: 'u-viewer' })
                )
            )
        )
        expect(otherByMember).toBeInstanceOf(OrganizationForbidden)

        const otherByAdmin = await Effect.runPromise(
            run(admin, (service) =>
                service.effective('org-1', {
                    subjectId: 'u-viewer',
                    scopeType: 'organization',
                })
            )
        )
        expect(otherByAdmin.role).toBe('owner')
        expect(otherByAdmin.sources[0]).toMatchObject({
            kind: 'binding',
            bindingId: 'b-owner',
        })
    })

    it('combines group bindings and scope inheritance for effective access', async () => {
        await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    subjectType: 'group',
                    subjectId: 'g-1',
                    role: 'admin',
                    scopeType: 'project',
                    scopeId: 'p-1',
                })
            )
        )
        const answer = await Effect.runPromise(
            run(admin, (service) =>
                service.effective('org-1', {
                    subjectId: 'u-member',
                    scopeType: 'project',
                    scopeId: 'p-1',
                })
            )
        )
        expect(answer.role).toBe('admin')
        expect(answer.scopeType).toBe('project')
        expect(answer.permissions).toContain('organization:members:manage')
        expect(answer.sources).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: 'binding',
                    subjectType: 'group',
                    subjectId: 'g-1',
                }),
                expect.objectContaining({ kind: 'membership' }),
            ])
        )
    })

    it('refuses effective access at a scope target outside the organization', async () => {
        const refusal = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.effective('org-1', {
                        subjectId: 'u-member',
                        scopeType: 'project',
                        scopeId: 'p-2',
                    })
                )
            )
        )
        expect(refusal).toBeInstanceOf(OrganizationForbidden)
    })
})
