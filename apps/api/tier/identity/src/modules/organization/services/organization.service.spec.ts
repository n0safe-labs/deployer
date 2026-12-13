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
import { ForbiddenError } from '@n0safe-labs/errors'

import type { OrganizationRole } from '@deployer/identity-contracts'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { AuditService } from '@identity/modules/audit/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    OrganizationConflict,
    OrganizationForbidden,
    OrganizationMemberNotFound,
} from '../organization.errors'
import {
    OrganizationRepository,
    type MemberRecord,
    type OrganizationRecord,
    type OrganizationWithRole,
    type UserAccount,
} from '../repositories/organization.repository'

import { OrganizationService } from './organization.service'

type State = {
    organizations: Map<string, OrganizationRecord>
    memberships: Map<string, Map<string, OrganizationRole>>
    sessions: Map<string, string | null>
    nextId: number
}

const users = new Map<string, UserAccount>([
    ['u-owner', { id: 'u-owner', email: 'owner@example.com', name: 'Owner' }],
    ['u-admin', { id: 'u-admin', email: 'admin@example.com', name: 'Admin' }],
    [
        'u-member',
        { id: 'u-member', email: 'member@example.com', name: 'Member' },
    ],
    [
        'u-outsider',
        { id: 'u-outsider', email: 'outsider@example.com', name: 'Outsider' },
    ],
    [
        'u-owner2',
        { id: 'u-owner2', email: 'owner2@example.com', name: 'Second' },
    ],
])

const organizationRecord = (
    id: string,
    name: string,
    slug: string
): OrganizationRecord => ({
    id,
    name,
    slug,
    logo: null,
    createdBy: null,
    isDefault: false,
    createdAt: new Date('2026-12-01T12:00:00Z'),
    updatedAt: new Date('2026-12-01T12:00:00Z'),
})

class FakeOrganizationRepository {
    state: State = {
        organizations: new Map(),
        memberships: new Map(),
        sessions: new Map([
            ['session-1', null],
            ['session-2', null],
        ]),
        nextId: 3,
    }

    constructor() {
        this.state.organizations.set(
            'org-1',
            organizationRecord('org-1', 'Acme', 'acme')
        )
        this.state.organizations.set(
            'org-2',
            organizationRecord('org-2', 'Beta', 'beta')
        )
        this.state.memberships.set(
            'org-1',
            new Map([
                ['u-owner', 'owner'],
                ['u-admin', 'admin'],
                ['u-member', 'member'],
            ])
        )
        this.state.memberships.set('org-2', new Map([['u-owner2', 'owner']]))
    }

    private roleOf(
        organizationId: string,
        userId: string
    ): OrganizationRole | undefined {
        return this.state.memberships.get(organizationId)?.get(userId)
    }

    findById(id: string) {
        return Effect.succeed(this.state.organizations.get(id) ?? null)
    }

    membershipOf(organizationId: string, userId: string) {
        const role = this.roleOf(organizationId, userId)
        return Effect.succeed(role === undefined ? null : { role })
    }

    memberCount(organizationId: string) {
        return Effect.succeed(
            this.state.memberships.get(organizationId)?.size ?? 0
        )
    }

    listForUser(userId: string): Effect.Effect<OrganizationWithRole[]> {
        const rows: OrganizationWithRole[] = []
        for (const [organizationId, members] of this.state.memberships) {
            const role = members.get(userId)
            const organization = this.state.organizations.get(organizationId)
            if (role === undefined || organization === undefined) continue
            rows.push({ ...organization, role, memberCount: members.size })
        }
        return Effect.succeed(rows)
    }

    listAll(): Effect.Effect<OrganizationRecord[]> {
        return Effect.succeed([...this.state.organizations.values()])
    }

    members(organizationId: string): Effect.Effect<MemberRecord[]> {
        const members = this.state.memberships.get(organizationId)
        if (members === undefined) return Effect.succeed([])
        const rows: MemberRecord[] = []
        for (const [userId, role] of members) {
            const account = users.get(userId)
            if (account === undefined) continue
            rows.push({
                userId,
                role,
                email: account.email,
                name: account.name,
                joinedAt: new Date('2026-12-01T12:00:00Z'),
            })
        }
        return Effect.succeed(rows)
    }

    memberByEmail(organizationId: string, email: string) {
        const members = this.state.memberships.get(organizationId)
        if (members !== undefined) {
            for (const [userId, role] of members) {
                if (users.get(userId)?.email === email) {
                    return Effect.succeed({ userId, role })
                }
            }
        }
        return Effect.succeed(null)
    }

    userAccount(userId: string) {
        return Effect.succeed(users.get(userId) ?? null)
    }

    createWithOwner(input: {
        readonly name: string
        readonly slug: string
        readonly logo: string | null
        readonly createdBy: string
    }): Effect.Effect<OrganizationRecord | null> {
        for (const organization of this.state.organizations.values()) {
            if (organization.slug === input.slug) return Effect.succeed(null)
        }
        const id = `org-${String(this.state.nextId)}`
        this.state.nextId += 1
        const organization: OrganizationRecord = {
            id,
            name: input.name,
            slug: input.slug,
            logo: input.logo,
            createdBy: input.createdBy,
            isDefault: false,
            createdAt: new Date(),
            updatedAt: new Date(),
        }
        this.state.organizations.set(id, organization)
        this.state.memberships.set(id, new Map([[input.createdBy, 'owner']]))
        return Effect.succeed(organization)
    }

    update(
        id: string,
        patch: { name?: string; slug?: string; logo?: string | null }
    ): Effect.Effect<OrganizationRecord | null> {
        const organization = this.state.organizations.get(id)
        if (organization === undefined) return Effect.succeed(null)
        if (
            patch.slug !== undefined &&
            [...this.state.organizations.values()].some(
                (row) => row.id !== id && row.slug === patch.slug
            )
        ) {
            return Effect.succeed(null)
        }
        const updated: OrganizationRecord = {
            ...organization,
            ...(patch.name === undefined ? {} : { name: patch.name }),
            ...(patch.slug === undefined ? {} : { slug: patch.slug }),
            ...(patch.logo === undefined ? {} : { logo: patch.logo }),
            updatedAt: new Date(),
        }
        this.state.organizations.set(id, updated)
        return Effect.succeed(updated)
    }

    delete(id: string): Effect.Effect<boolean> {
        const existed = this.state.organizations.delete(id)
        this.state.memberships.delete(id)
        return Effect.succeed(existed)
    }

    setMemberRole(
        organizationId: string,
        userId: string,
        role: OrganizationRole
    ): Effect.Effect<boolean> {
        const members = this.state.memberships.get(organizationId)
        if (!members?.has(userId)) {
            return Effect.succeed(false)
        }
        members.set(userId, role)
        return Effect.succeed(true)
    }

    removeMember(
        organizationId: string,
        userId: string
    ): Effect.Effect<boolean> {
        return Effect.succeed(
            this.state.memberships.get(organizationId)?.delete(userId) ?? false
        )
    }

    countOwners(organizationId: string): Effect.Effect<number> {
        const members = this.state.memberships.get(organizationId)
        if (members === undefined) return Effect.succeed(0)
        let owners = 0
        for (const role of members.values()) {
            if (role === 'owner') owners += 1
        }
        return Effect.succeed(owners)
    }

    transferOwnership(
        organizationId: string,
        fromUserId: string,
        toUserId: string
    ): Effect.Effect<'transferred' | 'target_missing' | 'already_owner'> {
        const members = this.state.memberships.get(organizationId)
        if (!members?.has(toUserId)) {
            return Effect.succeed('target_missing')
        }
        if (members.get(toUserId) === 'owner') {
            return Effect.succeed('already_owner')
        }
        members.set(fromUserId, 'admin')
        members.set(toUserId, 'owner')
        return Effect.succeed('transferred')
    }

    setSessionOrganization(
        sessionId: string,
        organizationId: string
    ): Effect.Effect<boolean> {
        if (!this.state.sessions.has(sessionId)) return Effect.succeed(false)
        this.state.sessions.set(sessionId, organizationId)
        return Effect.succeed(true)
    }

    activeOrganizationForSession(sessionId: string) {
        return Effect.succeed(this.state.sessions.get(sessionId) ?? null)
    }

    ensureDefaultMembership(): Effect.Effect<void> {
        return Effect.void
    }
}

class FakeAudit {
    readonly events: unknown[] = []
    record(event: unknown) {
        this.events.push(event)
        return Effect.void
    }
}

class FakeStepUp {
    ok = true
    assertCritical() {
        return this.ok
            ? Effect.void
            : Effect.fail(new ForbiddenError('step-up required'))
    }
}

describe('OrganizationService authorization', () => {
    let repository: FakeOrganizationRepository
    let audit: FakeAudit
    let stepUp: FakeStepUp

    beforeEach(() => {
        repository = new FakeOrganizationRepository()
        audit = new FakeAudit()
        stepUp = new FakeStepUp()
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            service: OrganizationService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | OrganizationRepository
            | AuditService
            | StepUpService
        >
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const service = yield* OrganizationService
            return yield* use(service)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        OrganizationService,
                        new OrganizationService.live()
                    ),
                    Layer.succeed(OrganizationRepository, repository as never),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, audit as never),
                    Layer.succeed(StepUpService, stepUp as never)
                )
            )
        )

    const owner = Actor.user('u-owner', 'user', 'session-1')
    const admin = Actor.user('u-admin', 'user', 'session-1')
    const member = Actor.user('u-member', 'user', 'session-1')
    const outsider = Actor.user('u-outsider', 'user', 'session-1')
    const platform = Actor.user('u-platform', 'admin', 'session-2')

    it('refuses a non-member every read and mutation of a tenant', async () => {
        for (const call of [
            (service: OrganizationService['Service']) => service.get('org-1'),
            (service: OrganizationService['Service']) =>
                service.listMembers('org-1'),
            (service: OrganizationService['Service']) =>
                service.update('org-1', { name: 'Hijacked' }),
            (service: OrganizationService['Service']) =>
                service.setMemberRole('org-1', 'u-member', 'admin'),
            (service: OrganizationService['Service']) =>
                service.removeMember('org-1', 'u-member'),
            (service: OrganizationService['Service']) =>
                service.remove('org-1'),
            (service: OrganizationService['Service']) =>
                service.transferOwnership('org-1', 'u-member'),
        ]) {
            const outcome = await Effect.runPromise(
                Effect.flip(run(outsider, call))
            )
            expect(outcome).toBeInstanceOf(OrganizationForbidden)
        }
    })

    it('lets a platform administrator read and manage a tenant without a membership', async () => {
        const organization = await Effect.runPromise(
            run(platform, (service) => service.get('org-1'))
        )
        expect(organization).toMatchObject({ id: 'org-1', role: 'owner' })

        const updated = await Effect.runPromise(
            run(platform, (service) =>
                service.update('org-1', { name: 'Renamed' })
            )
        )
        expect(updated.name).toBe('Renamed')

        const changed = await Effect.runPromise(
            run(platform, (service) =>
                service.setMemberRole('org-1', 'u-member', 'viewer')
            )
        )
        expect(changed.role).toBe('viewer')
    })

    it('refuses a plain member the administrative mutations', async () => {
        for (const call of [
            (service: OrganizationService['Service']) =>
                service.update('org-1', { name: 'Nope' }),
            (service: OrganizationService['Service']) =>
                service.setMemberRole('org-1', 'u-member', 'viewer'),
            (service: OrganizationService['Service']) =>
                service.removeMember('org-1', 'u-member'),
            (service: OrganizationService['Service']) =>
                service.remove('org-1'),
        ]) {
            const outcome = await Effect.runPromise(
                Effect.flip(run(member, call))
            )
            expect(outcome).toBeInstanceOf(OrganizationForbidden)
        }
    })

    it('never lets an admin change or remove an owner, nor remove itself', async () => {
        const demoteOwner = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) =>
                    service.setMemberRole('org-1', 'u-owner', 'admin')
                )
            )
        )
        expect(demoteOwner).toBeInstanceOf(OrganizationForbidden)

        const removeOwner = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) =>
                    service.removeMember('org-1', 'u-owner')
                )
            )
        )
        expect(removeOwner).toBeInstanceOf(OrganizationForbidden)

        const removeSelf = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) =>
                    service.removeMember('org-1', 'u-admin')
                )
            )
        )
        expect(removeSelf).toBeInstanceOf(OrganizationForbidden)
    })

    it('keeps the last owner on demote, remove and leave', async () => {
        const demote = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.setMemberRole('org-1', 'u-owner', 'admin')
                )
            )
        )
        expect(demote).toBeInstanceOf(OrganizationForbidden)

        const leave = await Effect.runPromise(
            Effect.flip(run(owner, (service) => service.leave('org-1')))
        )
        expect(leave).toBeInstanceOf(OrganizationForbidden)

        // A second owner makes a self-demotion legal; the invariant is "at least one".
        repository.state.memberships.get('org-2')?.set('u-owner2', 'owner')
        repository.state.memberships.get('org-1')?.set('u-owner2', 'owner')
        const demoted = await Effect.runPromise(
            run(owner, (service) =>
                service.setMemberRole('org-1', 'u-owner', 'admin')
            )
        )
        expect(demoted.role).toBe('admin')
    })

    it('refuses an owner removal of the only owner through the platform-admin bypass too', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(platform, (service) =>
                    service.setMemberRole('org-1', 'u-owner', 'admin')
                )
            )
        )
        expect(outcome).toBeInstanceOf(OrganizationForbidden)
    })

    it('requires a passkey step-up to delete and to transfer ownership', async () => {
        stepUp.ok = false
        const deleteRefused = await Effect.runPromise(
            Effect.flip(run(owner, (service) => service.remove('org-1')))
        )
        expect(deleteRefused).toBeInstanceOf(OrganizationForbidden)

        const transferRefused = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.transferOwnership('org-1', 'u-member')
                )
            )
        )
        expect(transferRefused).toBeInstanceOf(OrganizationForbidden)

        stepUp.ok = true
        await Effect.runPromise(
            run(owner, (service) =>
                service.transferOwnership('org-1', 'u-member')
            )
        )
        expect(repository.state.memberships.get('org-1')?.get('u-member')).toBe(
            'owner'
        )
        expect(repository.state.memberships.get('org-1')?.get('u-owner')).toBe(
            'admin'
        )
    })

    it('refuses a transfer to a non-member', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.transferOwnership('org-1', 'u-outsider')
                )
            )
        )
        expect(outcome).toBeInstanceOf(OrganizationMemberNotFound)
    })

    it('creates an organization with the caller as owner and suffixes a generated collision', async () => {
        const created = await Effect.runPromise(
            run(member, (service) => service.create({ name: 'Acme' }))
        )
        expect(created.role).toBe('owner')
        expect(created.slug).toBe('acme-2')
        expect(
            repository.state.memberships.get(created.id)?.get('u-member')
        ).toBe('owner')

        const explicit = await Effect.runPromise(
            Effect.flip(
                run(member, (service) =>
                    service.create({ name: 'Acme Again', slug: 'acme' })
                )
            )
        )
        expect(explicit).toBeInstanceOf(OrganizationConflict)
    })

    it('writes the active organization on the CURRENT session and refuses a non-member', async () => {
        const switched = await Effect.runPromise(
            run(owner, (service) => service.switchContext('org-1'))
        )
        expect(switched.role).toBe('owner')
        expect(repository.state.sessions.get('session-1')).toBe('org-1')

        const refused = await Effect.runPromise(
            Effect.flip(
                run(outsider, (service) => service.switchContext('org-1'))
            )
        )
        expect(refused).toBeInstanceOf(OrganizationForbidden)

        const platformSwitch = await Effect.runPromise(
            run(platform, (service) => service.switchContext('org-1'))
        )
        expect(platformSwitch.role).toBe('owner')
        expect(repository.state.sessions.get('session-2')).toBe('org-1')
    })

    it('answers the session active organization only when the caller can still enter it', async () => {
        const before = await Effect.runPromise(
            run(owner, (service) => service.list())
        )
        expect(before.organizations.map((row) => row.id)).toEqual(['org-1'])
        expect(before.activeOrganizationId).toBeNull()

        await Effect.runPromise(
            run(owner, (service) => service.switchContext('org-1'))
        )
        const after = await Effect.runPromise(
            run(owner, (service) => service.list())
        )
        expect(after.activeOrganizationId).toBe('org-1')

        // A stale session pointer at a tenant the caller cannot enter reads null.
        repository.state.sessions.set('session-1', 'org-2')
        const stale = await Effect.runPromise(
            run(owner, (service) => service.list())
        )
        expect(stale.activeOrganizationId).toBeNull()
    })

    it('deletes only for an actual owner, after the step-up', async () => {
        const platformRefused = await Effect.runPromise(
            Effect.flip(run(platform, (service) => service.remove('org-1')))
        )
        expect(platformRefused).toBeInstanceOf(OrganizationForbidden)

        await Effect.runPromise(
            run(owner, (service) => service.remove('org-1'))
        )
        expect(repository.state.organizations.has('org-1')).toBe(false)
        expect(audit.events).toContainEqual(
            expect.objectContaining({ action: 'organization-deleted' })
        )
    })
})
