import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor, provideTo } from '@n0safe-labs/effect-core'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { OrganizationsService } from './organizations.service'

const joinedAt = new Date('2026-12-01T08:00:00Z')
const invitedAt = new Date('2026-12-08T09:00:00Z')
const expiresAt = new Date('2026-12-11T09:00:00Z')

const owner = {
    id: 'org-1',
    name: 'Acme',
    slug: 'acme',
    role: 'owner',
    memberCount: 2,
}
const admin = {
    id: 'org-2',
    name: 'Beta',
    slug: 'beta',
    role: 'admin',
    memberCount: 1,
}

const memberRows = [
    {
        userId: 'u-1',
        name: 'Ada',
        email: 'ada@example.com',
        role: 'owner',
        joinedAt,
    },
    {
        userId: 'u-2',
        name: 'Bob',
        email: 'bob@example.com',
        role: 'admin',
        joinedAt,
    },
]

const invitationRow = {
    id: 'inv-1',
    email: 'cara@example.com',
    role: 'member',
    status: 'pending' as const,
    createdAt: invitedAt,
    expiresAt,
    invitedByEmail: 'ada@example.com',
}

/** Every call the service makes, with a real-shaped answer. A test overrides only the one it drives. */
function fakeClients() {
    return {
        list: vi.fn(() =>
            Effect.succeed({
                data: [owner, admin],
                activeOrganizationId: 'org-1',
            })
        ),
        create: vi.fn(() =>
            Effect.succeed({
                id: 'org-3',
                name: 'Gamma',
                slug: 'gamma',
                role: 'owner',
            })
        ),
        switchContext: vi.fn(() => Effect.succeed({ organizationId: 'org-2' })),
        update: vi.fn(() => Effect.succeed({ ...owner, name: 'Acme renamed' })),
        remove: vi.fn(() => Effect.succeed({ deleted: true })),
        membersList: vi.fn(() => Effect.succeed({ data: memberRows })),
        setRole: vi.fn(() =>
            Effect.succeed({ ...memberRows[1], role: 'admin' })
        ),
        memberRemove: vi.fn(() => Effect.succeed({ deleted: true })),
        leave: vi.fn(() => Effect.succeed({ left: true })),
        transferOwnership: vi.fn(() => Effect.succeed({ transferred: true })),
        invitationsList: vi.fn(() => Effect.succeed({ data: [invitationRow] })),
        invitationCreate: vi.fn(() =>
            Effect.succeed({ invitation: invitationRow })
        ),
        invitationRevoke: vi.fn(() => Effect.succeed({ revoked: true })),
        invitationResend: vi.fn(() =>
            Effect.succeed({
                invitation: invitationRow,
                token: 'resent-token-1234567890',
                emailDelivered: false,
                emailReason: 'smtp_not_configured',
            })
        ),
        preview: vi.fn(() =>
            Effect.succeed({
                organizationName: 'Acme',
                organizationSlug: 'acme',
                email: 'cara@example.com',
                role: 'member',
                status: 'pending' as const,
                expiresAt,
            })
        ),
        accept: vi.fn(() => Effect.succeed({ organizationId: 'org-1' })),
        decline: vi.fn(() => Effect.succeed({ declined: true })),
        serviceAccountsList: vi.fn(() =>
            Effect.succeed({ data: [serviceAccountRow] })
        ),
        serviceAccountGet: vi.fn(() => Effect.succeed(serviceAccountRow)),
        serviceAccountCreate: vi.fn(() => Effect.succeed(serviceAccountRow)),
        serviceAccountRevoke: vi.fn(() => Effect.succeed({ revoked: true })),
        serviceAccountMintToken: vi.fn(() =>
            Effect.succeed({
                token: 'dsa_raw-token-value',
                tokenId: 'tok-1',
                tokenPrefix: 'dsa_raw-toke',
                tokenMetadata: serviceAccountTokenRow,
            })
        ),
        serviceAccountRotateToken: vi.fn(() =>
            Effect.succeed({
                token: 'dsa_rotated-token',
                tokenId: 'tok-2',
                tokenPrefix: 'dsa_rotated-',
                tokenMetadata: {
                    ...serviceAccountTokenRow,
                    id: 'tok-2',
                    rotatedFromId: 'tok-1',
                },
                rotated: {
                    ...serviceAccountTokenRow,
                    rotatedToId: 'tok-2',
                },
            })
        ),
        serviceAccountRevokeToken: vi.fn(() =>
            Effect.succeed({ revoked: true })
        ),
    }
}

const serviceAccountTokenRow = {
    id: 'tok-1',
    serviceAccountId: 'sa-1',
    name: 'ci',
    tokenPrefix: 'dsa_raw-toke',
    role: 'viewer',
    expiresAt,
    revokedAt: null,
    rotatedFromId: null,
    rotatedToId: null,
    lastUsedAt: null,
    createdAt: invitedAt,
}

const serviceAccountRow = {
    id: 'sa-1',
    organizationId: 'org-1',
    name: 'deploy-bot',
    description: 'CI deploy identity',
    role: 'viewer',
    status: 'active' as const,
    createdBy: 'u-1',
    expiresAt,
    revokedAt: null,
    createdAt: invitedAt,
    updatedAt: joinedAt,
    tokens: [serviceAccountTokenRow],
    memberships: [
        {
            id: 'mem-1',
            scopeType: 'project' as const,
            scopeId: 'p-1',
            role: 'member',
            createdAt: invitedAt,
        },
    ],
}

type Fakes = ReturnType<typeof fakeClients>

function makeService(overrides: Partial<Fakes> = {}, platformRole = 'user') {
    const fakes = { ...fakeClients(), ...overrides }
    const effect = {
        organization: {
            list: fakes.list,
            create: fakes.create,
            switchContext: fakes.switchContext,
            update: fakes.update,
            remove: fakes.remove,
            members: {
                list: fakes.membersList,
                setRole: fakes.setRole,
                remove: fakes.memberRemove,
                leave: fakes.leave,
                transferOwnership: fakes.transferOwnership,
            },
            invitations: {
                list: fakes.invitationsList,
                create: fakes.invitationCreate,
                revoke: fakes.invitationRevoke,
                resend: fakes.invitationResend,
                preview: fakes.preview,
                accept: fakes.accept,
                decline: fakes.decline,
            },
            serviceAccounts: {
                list: fakes.serviceAccountsList,
                get: fakes.serviceAccountGet,
                create: fakes.serviceAccountCreate,
                revoke: fakes.serviceAccountRevoke,
                mintToken: fakes.serviceAccountMintToken,
                rotateToken: fakes.serviceAccountRotateToken,
                revokeToken: fakes.serviceAccountRevokeToken,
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
                Actor.user('u-1', platformRole, 'session-1')
            )
        )
    )

    return { service, ...fakes }
}

describe('OrganizationsService context', () => {
    it('composes the active organization, the switcher rows and the owner capabilities', async () => {
        const { service, list } = makeService()

        const answer = await Effect.runPromise(service.context())

        expect(list).toHaveBeenCalledTimes(1)
        expect(answer.activeOrganizationId).toBe('org-1')
        expect(answer.organizations).toEqual([
            expect.objectContaining({
                id: 'org-1',
                role: 'owner',
                roleLabel: 'Owner',
                memberCount: 2,
            }),
            expect.objectContaining({ id: 'org-2', role: 'admin' }),
        ])
        expect(answer.capabilities).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: true,
            canDelete: true,
        })
    })

    it('uses the session’s active claim instead of the first membership', async () => {
        const { service } = makeService({
            list: vi.fn(() =>
                Effect.succeed({
                    data: [owner, admin],
                    activeOrganizationId: 'org-2',
                })
            ),
        })

        const answer = await Effect.runPromise(service.context())

        expect(answer.activeOrganizationId).toBe('org-2')
        expect(answer.capabilities).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: false,
            canDelete: false,
        })
    })

    it('gives a platform administrator every capability', async () => {
        const { service } = makeService(
            {
                list: vi.fn(() =>
                    Effect.succeed({
                        data: [{ ...owner, role: 'member' }],
                        activeOrganizationId: 'org-1',
                    })
                ),
            },
            'admin'
        )

        const answer = await Effect.runPromise(service.context())

        expect(answer.capabilities).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: true,
            canDelete: true,
        })
    })

    it('switches through identity and answers the new active organization', async () => {
        const { service, switchContext, list } = makeService()

        const answer = await Effect.runPromise(service.switch('org-2'))

        expect(switchContext).toHaveBeenCalledWith({
            params: { organizationId: 'org-2' },
        })
        expect(list).toHaveBeenCalledTimes(1)
        expect(answer.activeOrganizationId).toBe('org-2')
        expect(answer.capabilities).toEqual({
            canManage: true,
            canInvite: true,
            canTransfer: false,
            canDelete: false,
        })
    })

    it('forwards create without inventing a slug, and counts the creator as the first member', async () => {
        const { service, create } = makeService()

        const answer = await Effect.runPromise(
            service.create({ name: 'Gamma' })
        )

        expect(create).toHaveBeenCalledWith({ name: 'Gamma' })
        expect(answer).toMatchObject({
            id: 'org-3',
            role: 'owner',
            memberCount: 1,
        })
    })
})

describe('OrganizationsService members', () => {
    it('marks the caller and words every role', async () => {
        const { service, membersList } = makeService()

        const answer = await Effect.runPromise(service.members('org-1'))

        expect(membersList).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
        })
        expect(answer.total).toBe(2)
        expect(answer.items[0]).toMatchObject({
            userId: 'u-1',
            isYou: true,
            roleLabel: 'Owner',
            joinedAt: joinedAt.toISOString(),
        })
        expect(answer.items[1]).toMatchObject({
            userId: 'u-2',
            isYou: false,
            roleLabel: 'Admin',
        })
    })

    it('forwards a role change untouched and answers the updated member', async () => {
        const { service, setRole } = makeService()

        const answer = await Effect.runPromise(
            service.memberSetRole('org-1', 'u-2', 'admin')
        )

        expect(setRole).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', userId: 'u-2' },
            body: { role: 'admin' },
        })
        expect(answer).toMatchObject({
            userId: 'u-2',
            role: 'admin',
            roleLabel: 'Admin',
            isYou: false,
        })
    })

    it('forwards remove, leave and transfer, and answers the screen’s words', async () => {
        const { service, memberRemove, leave, transferOwnership } =
            makeService()

        await expect(
            Effect.runPromise(service.memberRemove('org-1', 'u-2'))
        ).resolves.toEqual({ removed: true })
        await expect(
            Effect.runPromise(service.memberLeave('org-1'))
        ).resolves.toEqual({ left: true })
        await expect(
            Effect.runPromise(service.transferOwnership('org-1', 'u-2'))
        ).resolves.toEqual({ transferred: true })

        expect(memberRemove).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', userId: 'u-2' },
        })
        expect(leave).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
        })
        expect(transferOwnership).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            body: { userId: 'u-2' },
        })
    })

    it('propagates identity’s refusal instead of turning it into an empty list', async () => {
        const { service } = makeService({
            membersList: vi.fn(() =>
                Effect.fail(new Error('the caller is not a member'))
            ) as unknown as Fakes['membersList'],
        })

        await expect(
            Effect.runPromise(service.members('org-1'))
        ).rejects.toThrow('the caller is not a member')
    })
})

describe('OrganizationsService invitations', () => {
    it('lists the invitations with their labels and state', async () => {
        const { service, invitationsList } = makeService()

        const answer = await Effect.runPromise(service.invitations('org-1'))

        expect(invitationsList).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            query: {},
        })
        expect(answer.total).toBe(1)
        expect(answer.items[0]).toEqual({
            id: 'inv-1',
            email: 'cara@example.com',
            role: 'member',
            roleLabel: 'Member',
            status: 'pending',
            createdAt: invitedAt.toISOString(),
            expiresAt: expiresAt.toISOString(),
            invitedBy: 'ada@example.com',
        })
    })

    it('forwards an invitation and its role', async () => {
        const { service, invitationCreate } = makeService()

        const answer = await Effect.runPromise(
            service.invitationCreate('org-1', {
                email: 'cara@example.com',
                role: 'member',
            })
        )

        expect(invitationCreate).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            body: { email: 'cara@example.com', role: 'member' },
        })
        expect(answer.id).toBe('inv-1')
    })

    it('forwards revoke, preview, accept and decline', async () => {
        const { service, invitationRevoke, preview, accept, decline } =
            makeService()

        await expect(
            Effect.runPromise(service.invitationRevoke('org-1', 'inv-1'))
        ).resolves.toEqual({ revoked: true })
        await expect(
            Effect.runPromise(service.invitationPreview('token-1234567890'))
        ).resolves.toMatchObject({ state: 'pending', roleLabel: 'Member' })
        await expect(
            Effect.runPromise(service.invitationAccept('token-1234567890'))
        ).resolves.toEqual({ accepted: true, organizationId: 'org-1' })
        await expect(
            Effect.runPromise(service.invitationDecline('token-1234567890'))
        ).resolves.toEqual({ declined: true })

        expect(invitationRevoke).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', invitationId: 'inv-1' },
        })
        expect(preview).toHaveBeenCalledWith({
            query: { token: 'token-1234567890' },
        })
        expect(accept).toHaveBeenCalledWith({
            token: 'token-1234567890',
        })
        expect(decline).toHaveBeenCalledWith({
            token: 'token-1234567890',
        })
    })

    it('forwards an invitation resend and returns the rotated token once', async () => {
        const { service, invitationResend } = makeService()

        const answer = await Effect.runPromise(
            service.invitationResend('org-1', 'inv-1')
        )

        expect(invitationResend).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', invitationId: 'inv-1' },
        })
        expect(answer).toMatchObject({
            token: 'resent-token-1234567890',
            emailDelivered: false,
            emailReason: 'smtp_not_configured',
        })
        expect(answer.invitation).toMatchObject({
            id: 'inv-1',
            email: 'cara@example.com',
            roleLabel: 'Member',
            status: 'pending',
        })
    })
})

describe('OrganizationsService service accounts', () => {
    it('lists mapped service accounts with tokens and memberships, without secrets', async () => {
        const { service, serviceAccountsList } = makeService()

        const answer = await Effect.runPromise(service.serviceAccounts('org-1'))

        expect(serviceAccountsList).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
        })
        expect(answer.total).toBe(1)
        expect(answer.items[0]).toMatchObject({
            id: 'sa-1',
            organizationId: 'org-1',
            name: 'deploy-bot',
            role: 'viewer',
            roleLabel: 'Viewer',
            status: 'active',
            createdAt: invitedAt.toISOString(),
            updatedAt: joinedAt.toISOString(),
            tokens: [
                {
                    id: 'tok-1',
                    tokenPrefix: 'dsa_raw-toke',
                    roleLabel: 'Viewer',
                    expiresAt: expiresAt.toISOString(),
                    revokedAt: null,
                    rotatedFromId: null,
                    rotatedToId: null,
                    lastUsedAt: null,
                },
            ],
            memberships: [
                {
                    id: 'mem-1',
                    scopeType: 'project',
                    scopeId: 'p-1',
                    role: 'member',
                    roleLabel: 'Member',
                },
            ],
        })
        const serialized = JSON.stringify(answer)
        expect(serialized).not.toContain('dsa_raw-token-value')
        expect(serialized).not.toContain('tokenHash')
    })

    it('forwards get and create and maps the account', async () => {
        const { service, serviceAccountGet, serviceAccountCreate } =
            makeService()

        await expect(
            Effect.runPromise(service.serviceAccountGet('org-1', 'sa-1'))
        ).resolves.toMatchObject({ id: 'sa-1', roleLabel: 'Viewer' })
        expect(serviceAccountGet).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', accountId: 'sa-1' },
        })

        const created = await Effect.runPromise(
            service.serviceAccountCreate('org-1', {
                name: 'deploy-bot',
                description: 'CI deploy identity',
                role: 'viewer',
                expiresInDays: 30,
                memberships: [
                    { scopeType: 'project', scopeId: 'p-1', role: 'member' },
                ],
            })
        )
        expect(serviceAccountCreate).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            body: {
                name: 'deploy-bot',
                role: 'viewer',
                description: 'CI deploy identity',
                expiresInDays: 30,
                memberships: [
                    { scopeType: 'project', scopeId: 'p-1', role: 'member' },
                ],
            },
        })
        expect(created.id).toBe('sa-1')
    })

    it('forwards token mint/rotate/revoke and account revoke', async () => {
        const {
            service,
            serviceAccountMintToken,
            serviceAccountRotateToken,
            serviceAccountRevokeToken,
            serviceAccountRevoke,
        } = makeService()

        const minted = await Effect.runPromise(
            service.serviceAccountMintToken('org-1', 'sa-1', {
                name: 'ci',
                expiresInDays: 7,
            })
        )
        expect(serviceAccountMintToken).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', accountId: 'sa-1' },
            body: { name: 'ci', expiresInDays: 7 },
        })
        expect(minted.token).toBe('dsa_raw-token-value')
        expect(minted.tokenMetadata.tokenPrefix).toBe('dsa_raw-toke')
        expect(JSON.stringify(minted.tokenMetadata)).not.toContain(
            'dsa_raw-token-value'
        )

        const rotated = await Effect.runPromise(
            service.serviceAccountRotateToken('org-1', 'sa-1', 'tok-1', {
                overlapHours: 12,
                expiresInDays: 30,
            })
        )
        expect(serviceAccountRotateToken).toHaveBeenCalledWith({
            params: {
                organizationId: 'org-1',
                accountId: 'sa-1',
                tokenId: 'tok-1',
            },
            body: { overlapHours: 12, expiresInDays: 30 },
        })
        expect(rotated.token).toBe('dsa_rotated-token')
        expect(rotated.rotated.rotatedToId).toBe('tok-2')
        expect(rotated.tokenMetadata.rotatedFromId).toBe('tok-1')

        await expect(
            Effect.runPromise(
                service.serviceAccountRevokeToken('org-1', 'sa-1', 'tok-1')
            )
        ).resolves.toEqual({ revoked: true })
        expect(serviceAccountRevokeToken).toHaveBeenCalledWith({
            params: {
                organizationId: 'org-1',
                accountId: 'sa-1',
                tokenId: 'tok-1',
            },
        })

        await expect(
            Effect.runPromise(service.serviceAccountRevoke('org-1', 'sa-1'))
        ).resolves.toEqual({ revoked: true })
        expect(serviceAccountRevoke).toHaveBeenCalledWith({
            params: { organizationId: 'org-1', accountId: 'sa-1' },
        })
    })

    it('propagates identity typed refusals without turning them into empty reads', async () => {
        const { service } = makeService({
            serviceAccountsList: vi.fn(() =>
                Effect.fail(new Error('service_account_forbidden'))
            ) as unknown as Fakes['serviceAccountsList'],
        })

        await expect(
            Effect.runPromise(service.serviceAccounts('org-1'))
        ).rejects.toThrow('service_account_forbidden')
    })
})
