import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    OrganizationServiceAccount,
    OrganizationServiceAccountIssuedToken,
    OrganizationServiceAccountRotatedToken,
    OrganizationServiceAccountToken,
} from '@deployer/bff-contracts'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'

import {
    ServiceAccountsCommand,
    ServiceAccountsCreateCommand,
    ServiceAccountsListCommand,
    ServiceAccountsMintTokenCommand,
    ServiceAccountsRevokeCommand,
    ServiceAccountsRevokeTokenCommand,
    ServiceAccountsRotateTokenCommand,
    ServiceAccountsShowCommand,
} from './service-accounts.command'
import { ServiceAccountsCommandService } from './service-accounts.service'

const emptyStore = {} as CredentialStoreShape

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        ServiceAccountsCommandService | BffClient | CredentialStore
    >,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore),
            Effect.provideService(
                ServiceAccountsCommandService,
                new ServiceAccountsCommandService.live() as never
            )
        )
    )
}

const token = {
    id: 't1',
    serviceAccountId: 'a1',
    name: 'ci-token',
    tokenPrefix: 'dsa_abc123',
    role: 'admin',
    roleLabel: 'Admin',
    expiresAt: '2027-01-01T00:00:00.000Z',
    revokedAt: null,
    rotatedFromId: null,
    rotatedToId: null,
    lastUsedAt: null,
    createdAt: '2026-12-16T00:00:00.000Z',
} satisfies OrganizationServiceAccountToken

const account = {
    id: 'a1',
    organizationId: 'org-1',
    name: 'ci',
    description: 'Deploy pipeline',
    role: 'admin',
    roleLabel: 'Admin',
    status: 'active',
    createdBy: 'user-1',
    expiresAt: null,
    revokedAt: null,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    tokens: [token],
    memberships: [
        {
            id: 'm1',
            scopeType: 'project',
            scopeId: 'p1',
            role: 'admin',
            roleLabel: 'Admin',
            createdAt: '2026-12-16T00:00:00.000Z',
        },
    ],
} satisfies OrganizationServiceAccount

const issued = {
    token: 'dsa_raw_once_secret',
    tokenId: 't2',
    tokenPrefix: 'dsa_def456',
    tokenMetadata: {
        ...token,
        id: 't2',
        name: 'mint',
        tokenPrefix: 'dsa_def456',
    },
} satisfies OrganizationServiceAccountIssuedToken

const rotated = {
    token: 'dsa_raw_rotated_secret',
    tokenId: 't3',
    tokenPrefix: 'dsa_ghi789',
    tokenMetadata: {
        ...token,
        id: 't3',
        name: 'rotated',
        tokenPrefix: 'dsa_ghi789',
    },
    rotated: {
        ...token,
        id: 't1',
        expiresAt: '2026-12-17T00:00:00.000Z',
    },
} satisfies OrganizationServiceAccountRotatedToken

describe('service-accounts H06 commands', () => {
    it('lists accounts with token prefixes and never raw tokens or hashes', async () => {
        const calls: unknown[] = []
        const secretBearing = {
            ...account,
            tokenHash: 'sha256-deadbeef',
            tokens: [
                {
                    ...token,
                    tokenHash: 'sha256-tokenhash',
                    rawToken: 'dsa_raw_leak',
                },
            ],
        }
        const secretPage = { items: [secretBearing], total: 1 }
        const client = {
            organizations: {
                serviceAccounts: {
                    list: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(secretPage)
                    },
                },
            },
        }
        const result = await run(
            new ServiceAccountsListCommand().execute([], {
                organization: 'org-1',
            }),
            client
        )
        expect(calls).toEqual([{ params: { organizationId: 'org-1' } }])
        expect(result.data).toBe(secretPage)
        expect(result.human).toContain('a1  ci')
        expect(result.human).toContain('admin (Admin)')
        expect(result.human).toContain('active')
        expect(result.human).toContain('expires never')
        expect(result.human).toContain('tokens 1')
        expect(result.human).toContain('dsa_abc123')
        expect(result.human).not.toContain('sha256-deadbeef')
        expect(result.human).not.toContain('sha256-tokenhash')
        expect(result.human).not.toContain('dsa_raw_leak')
        expect(result.human).toContain('Total: 1')
    })

    it('shows one account with token metadata and memberships', async () => {
        const calls: unknown[] = []
        const client = {
            organizations: {
                serviceAccounts: {
                    get: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(account)
                    },
                },
            },
        }
        const result = await run(
            new ServiceAccountsShowCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
            }),
            client
        )
        expect(calls).toEqual([
            { params: { organizationId: 'org-1', accountId: 'a1' } },
        ])
        expect(result.data).toBe(account)
        expect(result.human).toContain('ci  a1')
        expect(result.human).toContain('Description: Deploy pipeline')
        expect(result.human).toContain('Token t1  ci-token  dsa_abc123')
        expect(result.human).toContain('Membership m1  project p1')
        expect(result.human).not.toContain('sha256')
    })

    it('creates an account without creating a token', async () => {
        const calls: unknown[] = []
        const client = {
            organizations: {
                serviceAccounts: {
                    create: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(account)
                    },
                },
            },
        }
        const created = await run(
            new ServiceAccountsCreateCommand().execute([], {
                organization: 'org-1',
                name: 'ci',
                role: 'admin',
                description: 'Deploy pipeline',
                expiresInDays: '90',
            }),
            client
        )
        await run(
            new ServiceAccountsCreateCommand().execute([], {
                organization: 'org-1',
                name: 'ci',
                role: 'admin',
            }),
            client
        )
        expect(calls).toEqual([
            {
                params: { organizationId: 'org-1' },
                body: {
                    name: 'ci',
                    role: 'admin',
                    description: 'Deploy pipeline',
                    expiresInDays: 90,
                },
            },
            {
                params: { organizationId: 'org-1' },
                body: { name: 'ci', role: 'admin' },
            },
        ])
        expect(created.data).toBe(account)
        expect(created.human).toContain('Created service account ci (a1)')
        expect(created.human).toContain('No token was created')
    })

    it('revokes an account and forwards exact params', async () => {
        const calls: unknown[] = []
        const client = {
            organizations: {
                serviceAccounts: {
                    revoke: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({ revoked: true as const })
                    },
                },
            },
        }
        const result = await run(
            new ServiceAccountsRevokeCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
            }),
            client
        )
        expect(calls).toEqual([
            { params: { organizationId: 'org-1', accountId: 'a1' } },
        ])
        expect(result.data).toEqual({ revoked: true })
        expect(result.human).toContain('Revoked service account a1')
    })

    it('mints a token forwarding optional fields and shows the raw token once', async () => {
        const calls: unknown[] = []
        const client = {
            organizations: {
                serviceAccounts: {
                    mintToken: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({
                            ...issued,
                            tokenMetadata: {
                                ...issued.tokenMetadata,
                                tokenHash: 'sha256-hidden',
                            },
                        })
                    },
                },
            },
        }
        const result = await run(
            new ServiceAccountsMintTokenCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
                name: 'mint',
                expiresInDays: '30',
            }),
            client
        )
        await run(
            new ServiceAccountsMintTokenCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
            }),
            client
        )
        expect(calls).toEqual([
            {
                params: { organizationId: 'org-1', accountId: 'a1' },
                body: { name: 'mint', expiresInDays: 30 },
            },
            {
                params: { organizationId: 'org-1', accountId: 'a1' },
                body: {},
            },
        ])
        expect(result.data.token).toBe('dsa_raw_once_secret')
        expect(result.human.split('dsa_raw_once_secret')).toHaveLength(2)
        expect(result.human).toContain('Minted token t2 (dsa_def456)')
        expect(result.human).toContain('for service account a1')
        expect(result.human).toContain('cannot be read back')
        expect(result.human).not.toContain('sha256-hidden')
    })

    it('rotates a token forwarding params/body and shows old expiry', async () => {
        const calls: unknown[] = []
        const client = {
            organizations: {
                serviceAccounts: {
                    rotateToken: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(rotated)
                    },
                },
            },
        }
        const result = await run(
            new ServiceAccountsRotateTokenCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
                token: 't1',
                expiresInDays: '90',
                overlapHours: '24',
            }),
            client
        )
        await run(
            new ServiceAccountsRotateTokenCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
                token: 't1',
            }),
            client
        )
        expect(calls).toEqual([
            {
                params: {
                    organizationId: 'org-1',
                    accountId: 'a1',
                    tokenId: 't1',
                },
                body: { expiresInDays: 90, overlapHours: 24 },
            },
            {
                params: {
                    organizationId: 'org-1',
                    accountId: 'a1',
                    tokenId: 't1',
                },
                body: {},
            },
        ])
        expect(result.data.token).toBe('dsa_raw_rotated_secret')
        expect(result.human.split('dsa_raw_rotated_secret')).toHaveLength(2)
        expect(result.human).toContain(
            'Previous token t1 (dsa_abc123) expires: 2026-12-17T00:00:00.000Z'
        )
        expect(result.human).toContain('cannot be read back')
    })

    it('revokes a token and surfaces typed refusals unchanged', async () => {
        const calls: unknown[] = []
        const refusal = { code: 'FORBIDDEN', message: 'not allowed' }
        const client = {
            organizations: {
                serviceAccounts: {
                    revokeToken: (input: unknown) => {
                        calls.push(input)
                        if (calls.length === 1) {
                            return Effect.succeed({ revoked: true as const })
                        }
                        return Effect.fail(refusal)
                    },
                },
            },
        }
        const result = await run(
            new ServiceAccountsRevokeTokenCommand().execute([], {
                organization: 'org-1',
                account: 'a1',
                token: 't1',
            }),
            client
        )
        expect(calls).toEqual([
            {
                params: {
                    organizationId: 'org-1',
                    accountId: 'a1',
                    tokenId: 't1',
                },
            },
        ])
        expect(result.data).toEqual({ revoked: true })
        expect(result.human).toContain(
            'Revoked token t1 for service account a1'
        )

        await expect(
            run(
                new ServiceAccountsRevokeTokenCommand().execute([], {
                    organization: 'org-1',
                    account: 'a1',
                    token: 't1',
                }),
                client
            )
        ).rejects.toBe(refusal)
    })

    it('rejects group invocation without a subcommand', async () => {
        const group = await run(
            new ServiceAccountsCommand().execute(),
            {}
        ).catch((cause: unknown) => cause)
        expect(group).toMatchObject({ code: 'USAGE' })
    })
})
