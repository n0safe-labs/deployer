import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor, provideTo } from '@n0safe-labs/effect-core'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { OrganizationsService } from './organizations.service'

const createdAt = new Date('2026-12-15T08:00:00Z')
const updatedAt = new Date('2026-12-15T09:00:00Z')

const bindingRow = {
    id: 'b-1',
    organizationId: 'org-1',
    subjectType: 'group' as const,
    subjectId: 'g-1',
    role: 'admin' as const,
    scopeType: 'project' as const,
    scopeId: 'p-1',
    grantedBy: 'u-1',
    createdAt,
    updatedAt,
}

const effectiveRow = {
    organizationId: 'org-1',
    subjectId: 'u-2',
    role: 'admin' as const,
    roleRank: 2,
    scopeType: 'project' as const,
    scopeId: 'p-1',
    permissions: ['organization:read', 'project:write'],
    sources: [
        {
            kind: 'binding' as const,
            bindingId: 'b-1',
            subjectType: 'group' as const,
            subjectId: 'g-1',
            role: 'admin' as const,
            scopeType: 'project' as const,
            scopeId: 'p-1',
        },
    ],
}

function fakeClients() {
    return {
        list: vi.fn((): Effect.Effect<unknown, unknown> =>
            Effect.succeed({ data: [bindingRow] })
        ),
        create: vi.fn((): Effect.Effect<unknown, unknown> =>
            Effect.succeed(bindingRow)
        ),
        remove: vi.fn((): Effect.Effect<unknown, unknown> =>
            Effect.succeed({ removed: true })
        ),
        effective: vi.fn((): Effect.Effect<unknown, unknown> =>
            Effect.succeed(effectiveRow)
        ),
    }
}

type Fakes = ReturnType<typeof fakeClients>

function makeService(overrides: Partial<Fakes> = {}) {
    const fakes = { ...fakeClients(), ...overrides }
    const effect = {
        organization: {
            roleBindings: {
                list: fakes.list,
                create: fakes.create,
                remove: fakes.remove,
                effective: fakes.effective,
            },
        },
    }

    const service = provideTo(new OrganizationsService.live(), (incoming) =>
        incoming.pipe(
            Effect.provideService(IdentityReadsPort, {
                effect,
            } as unknown as IdentityReadsPort['Service']),
            Effect.provideService(
                CurrentActor,
                Actor.user('u-1', 'user', 'session-1')
            )
        )
    )

    return { service, ...fakes }
}

describe('OrganizationsService role bindings', () => {
    it('lists and maps bindings with role labels, scope and ISO timestamps', async () => {
        const { service, list } = makeService()

        const answer = await Effect.runPromise(
            service.roleBindings('org-1', {
                subjectType: 'group',
                scopeType: 'project',
            })
        )

        expect(list).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            query: { subjectType: 'group', scopeType: 'project' },
        })
        expect(answer.total).toBe(1)
        expect(answer.items).toEqual([
            {
                id: 'b-1',
                organizationId: 'org-1',
                subjectType: 'group',
                subjectId: 'g-1',
                role: 'admin',
                roleLabel: 'Admin',
                scopeType: 'project',
                scopeId: 'p-1',
                grantedBy: 'u-1',
                createdAt: createdAt.toISOString(),
                updatedAt: updatedAt.toISOString(),
            },
        ])
    })

    it('forwards create with its target scope and maps the created binding', async () => {
        const { service, create } = makeService()

        const created = await Effect.runPromise(
            service.roleBindingCreate('org-1', {
                subjectType: 'group',
                subjectId: 'g-1',
                role: 'admin',
                scopeType: 'project',
                scopeId: 'p-1',
            })
        )

        expect(create).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            body: {
                subjectType: 'group',
                subjectId: 'g-1',
                role: 'admin',
                scopeType: 'project',
                scopeId: 'p-1',
            },
        })
        expect(created).toMatchObject({
            id: 'b-1',
            roleLabel: 'Admin',
            scopeType: 'project',
            scopeId: 'p-1',
        })
    })

    it('removes a binding through the identity procedure', async () => {
        const { service, remove } = makeService()

        const result = await Effect.runPromise(
            service.roleBindingRemove('org-1', 'b-1')
        )

        expect(remove).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', bindingId: 'b-1' },
        })
        expect(result).toEqual({ removed: true })
    })

    it('resolves effective access and maps role labels, permissions and sources', async () => {
        const { service, effective } = makeService()

        const answer = await Effect.runPromise(
            service.effectiveAccess('org-1', {
                subjectId: 'u-2',
                scopeType: 'project',
                scopeId: 'p-1',
            })
        )

        expect(effective).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            query: {
                subjectId: 'u-2',
                scopeType: 'project',
                scopeId: 'p-1',
            },
        })
        expect(answer).toEqual({
            organizationId: 'org-1',
            subjectId: 'u-2',
            role: 'admin',
            roleLabel: 'Admin',
            roleRank: 2,
            scopeType: 'project',
            scopeId: 'p-1',
            permissions: ['organization:read', 'project:write'],
            sources: [
                {
                    kind: 'binding',
                    bindingId: 'b-1',
                    subjectType: 'group',
                    subjectId: 'g-1',
                    role: 'admin',
                    roleLabel: 'Admin',
                    scopeType: 'project',
                    scopeId: 'p-1',
                },
            ],
        })
    })

    it('maps a subject with no grants to a null role and empty permissions', async () => {
        const { service } = makeService({
            effective: vi.fn(() =>
                Effect.succeed({
                    organizationId: 'org-1',
                    subjectId: 'u-9',
                    role: null,
                    roleRank: -1,
                    scopeType: 'organization' as const,
                    scopeId: null,
                    permissions: [],
                    sources: [],
                })
            ),
        })

        const answer = await Effect.runPromise(service.effectiveAccess('org-1'))

        expect(answer).toMatchObject({
            role: null,
            roleLabel: null,
            roleRank: -1,
            permissions: [],
            sources: [],
        })
    })

    it('propagates identity refusals instead of faking success', async () => {
        const { service } = makeService({
            create: vi.fn(() =>
                Effect.fail({ code: 'FORBIDDEN', message: 'nope' })
            ),
        })

        const failure = await Effect.runPromise(
            Effect.flip(
                service.roleBindingCreate('org-1', {
                    subjectType: 'user',
                    subjectId: 'u-2',
                    role: 'owner',
                    scopeType: 'organization',
                })
            )
        )

        expect(failure).toEqual({ code: 'FORBIDDEN', message: 'nope' })
    })
})
