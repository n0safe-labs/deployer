import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ServiceClients } from '@/clients/service-clients'
import {
    IdentityReadsPort,
    ProjectReadsPort,
} from '@/clients/service-clients.clients.port'

import { AccessRolesService } from './access-roles.service'

const color: string | null = null
const template: string | null = 'project-starter'
const role = {
    id: 'r-1',
    name: 'release-manager',
    label: 'Release manager',
    description: null,
    scope: 'project' as const,
    resourceId: 'p-1',
    rank: 0,
    color,
    isSystem: false,
    permissions: ['service:deploy'],
    template,
    assignedCount: 2,
}

const assignment = {
    id: 'a-1',
    subjectType: 'user' as const,
    subjectId: 'u-2',
    roleId: 'r-1',
    roleName: 'release-manager',
    roleLabel: 'Release manager',
    roleScope: 'project' as const,
    resourceId: 'p-1',
    scope: 'project' as const,
    scopeId: 'p-1',
    effect: 'allow' as const,
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    notBefore: null,
    condition: {
        kind: 'time' as const,
        params: { notBefore: '2026-12-01T00:00:00Z' },
        summary: 'from 2026-12-01',
    },
    reason: null,
    createdAt: new Date('2026-12-08T00:00:00Z'),
}

function makeService() {
    const list = vi.fn(() => Effect.succeed({ data: [role] }))
    const assignments = vi.fn(() => Effect.succeed({ data: [] }))
    const effective = vi.fn(() =>
        Effect.succeed({
            subjectId: 'u-1',
            scope: 'global' as const,
            scopeId: null,
            builtIn: ['role:read'],
            custom: ['service:deploy'],
            permissions: ['role:read', 'service:deploy'],
            denied: [],
            sources: ['support@global'],
        })
    )
    const create = vi.fn(() => Effect.succeed(role))
    const update = vi.fn(() => Effect.succeed(role))
    const assign = vi.fn(() => Effect.succeed(assignment))
    const service = provideTo(new AccessRolesService.live(), (effect) =>
        effect
            .pipe(
                Effect.provideService(IdentityReadsPort, {
                    effect: {
                        role: {
                            list,
                            assignments,
                            effective,
                            create,
                            assign,
                            unassign: vi.fn(),
                            update,
                            delete: vi.fn(),
                        },
                        user: {
                            list: vi.fn(() =>
                                Effect.succeed({ data: [], meta: {} })
                            ),
                        },
                    },
                } as unknown as IdentityReadsPort['Service'])
            )
            .pipe(
                Effect.provideService(ProjectReadsPort, {} as never),
                Effect.provideService(ServiceClients, {} as never)
            )
    )
    return {
        service,
        list,
        assignments,
        effective,
        create,
        update,
        assign,
    }
}

describe('AccessRolesService', () => {
    it('composes the role list with holders, scope and an effective viewer set', async () => {
        const { service } = makeService()

        const answer = await Effect.runPromise(service.list('u-1', 'admin'))

        expect(answer.roles).toEqual([
            expect.objectContaining({
                id: 'r-1',
                scope: 'project',
                resourceId: 'p-1',
                holders: 2,
                template: 'project-starter',
            }),
        ])
        expect(answer.catalog.length).toBeGreaterThan(0)
        expect(answer.assignments).toEqual([])
    })

    it('forwards the scope and resource of a new role, untouched', async () => {
        const { service, create } = makeService()

        await Effect.runPromise(
            service.create({
                name: 'release-manager',
                label: 'Release manager',
                rank: 0,
                description: null,
                scope: 'project',
                resourceId: 'p-1',
                permissions: ['service:deploy'],
            })
        )

        expect(create).toHaveBeenCalledWith({
            name: 'release-manager',
            scope: 'project',
            resourceId: 'p-1',
            rank: 0,
            label: 'Release manager',
            description: null,
            permissions: ['service:deploy'],
            template: null,
        })
    })

    it('forwards the creating template on create, and maps it back from identity', async () => {
        const { service, create } = makeService()

        const created = await Effect.runPromise(
            service.create({
                name: 'release-manager',
                label: 'Release manager',
                rank: 0,
                description: null,
                scope: 'project',
                resourceId: 'p-1',
                permissions: ['service:deploy'],
                template: 'project-starter',
            })
        )

        expect(create).toHaveBeenCalledWith(
            expect.objectContaining({ template: 'project-starter' })
        )
        expect(created.template).toBe('project-starter')
    })

    it('never sends a template on the patch path', async () => {
        const { service, update } = makeService()

        await Effect.runPromise(
            service.update('r-1', { label: 'Release managers' })
        )

        // Exact body equality: a `template` key here would fail this assertion.
        expect(update).toHaveBeenCalledWith({
            params: { id: 'r-1' },
            body: { label: 'Release managers' },
        })
    })

    it('forwards an assignment with its scope and grant terms to identity', async () => {
        const { service, assign } = makeService()

        const answer = await Effect.runPromise(
            service.assign({
                subjectType: 'user',
                subjectId: 'u-2',
                roleId: 'r-1',
                scope: 'project',
                scopeId: 'p-1',
                effect: 'deny',
                expiresAt: '2027-01-01T00:00:00.000Z',
                condition: {
                    kind: 'time',
                    params: { notBefore: '2027-01-01T00:00:00Z' },
                },
                reason: 'staging only',
            })
        )

        expect(assign).toHaveBeenCalledWith({
            subjectType: 'user',
            subjectId: 'u-2',
            roleId: 'r-1',
            scope: 'project',
            scopeId: 'p-1',
            effect: 'deny',
            expiresAt: '2027-01-01T00:00:00.000Z',
            condition: {
                kind: 'time',
                params: { notBefore: '2027-01-01T00:00:00Z' },
            },
            reason: 'staging only',
        })
        expect(answer.expiresAt).toBe('2027-01-01T00:00:00.000Z')
        expect(answer.condition?.summary).toBe('from 2026-12-01')
    })

    it('asks identity for the effective preview, not a BFF re-implementation', async () => {
        const { service, effective } = makeService()

        const answer = await Effect.runPromise(
            service.effective({ subjectId: 'u-1', scope: 'global' })
        )

        expect(effective).toHaveBeenCalledWith({
            query: { subjectId: 'u-1', scope: 'global' },
        })
        expect(answer.permissions).toEqual(['role:read', 'service:deploy'])
    })
})
