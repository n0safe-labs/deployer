import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    AccessApiKey,
    AccessEffectiveExplain,
    AccessRoleViolation,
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
import { CommandUsageError } from '../../../runtime/output-errors/errors'

import {
    AccessExplainCommand,
    AccessKeyCreateCommand,
    AccessKeyRevokeCommand,
    AccessKeyRotateCommand,
    AccessKeysCommand,
} from './access.command'
import { AccessCommandService } from './access.service'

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
        AccessCommandService | BffClient | CredentialStore
    >,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore),
            Effect.provideService(
                AccessCommandService,
                new AccessCommandService.live() as never
            )
        )
    )
}

const apiKey = {
    id: 'k1',
    name: 'ci',
    prefix: 'dk_test',
    role: 'admin',
    roleLabel: 'Admin',
    permissions: ['project:read'],
    ipAllowlist: ['10.0.0.0/8'],
    scope: {
        type: 'environment',
        projectId: 'p1',
        environmentId: 'e1',
        projectName: 'Shop',
        environmentName: 'production',
    },
    rotatedFromId: null,
    rotatedToId: null,
    rotationEndsAt: null,
    state: 'active',
    expiresAt: '2027-01-01T00:00:00.000Z',
    createdAt: '2026-12-16T00:00:00.000Z',
    lastUsedAt: null,
    revokedAt: null,
} satisfies AccessApiKey

const minted = { apiKey, key: 'dk_raw_once' }

const violation = {
    code: 'client_ip_unavailable',
    permission: 'project:read',
    grantId: 'g1',
    dependency: 'request_ip',
    detail: 'No client IP on the request',
} satisfies AccessRoleViolation

const explain = {
    subjectId: 'u1',
    scope: 'project',
    scopeId: 'p1',
    permission: 'project:read',
    allowed: false,
    builtIn: [],
    custom: [],
    permissions: [],
    denied: ['project:read'],
    sources: [],
    grants: [],
    decisions: [
        {
            permission: 'project:read',
            allowed: false,
            reason: 'Condition refused',
            grantId: 'g1',
            expiresAt: null,
            conditions: ['ip'],
            conditionRefusal: 'client_ip_unavailable',
            violations: [violation],
        },
    ],
    unattributed: [],
    violations: [violation],
} satisfies AccessEffectiveExplain

describe('access H06 commands', () => {
    it('creates a key with scope and collected allowlist, showing the raw key once', async () => {
        const calls: unknown[] = []
        const client = {
            access: {
                keys: {
                    create: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({
                            ...minted,
                            apiKey: {
                                ...apiKey,
                                ipAllowlist: ['10.0.0.0/8', '192.168.0.0/16'],
                            },
                        })
                    },
                },
            },
        }
        const command = new AccessKeyCreateCommand()
        const result = await run(
            command.execute([], {
                name: 'ci',
                role: 'admin',
                expiresInDays: '30',
                scope: 'environment',
                project: 'p1',
                environment: 'e1',
                allowCidr: ['10.0.0.0/8', '192.168.0.0/16'],
            }),
            client
        )

        expect(calls).toEqual([
            {
                name: 'ci',
                role: 'admin',
                expiresInDays: 30,
                scope: {
                    type: 'environment',
                    projectId: 'p1',
                    environmentId: 'e1',
                },
                ipAllowlist: ['10.0.0.0/8', '192.168.0.0/16'],
            },
        ])
        expect(result.data).toEqual({
            ...minted,
            apiKey: {
                ...apiKey,
                ipAllowlist: ['10.0.0.0/8', '192.168.0.0/16'],
            },
        })
        expect(result.human).toContain('Created API key ci (k1)')
        expect(result.human).toContain('Prefix: dk_test')
        expect(result.human).toContain('environment e1 in project p1')
        expect(result.human).toContain('10.0.0.0/8, 192.168.0.0/16')
        expect(result.human.split('dk_raw_once')).toHaveLength(2)
        expect(
            command.parseAllowCidr('b', command.parseAllowCidr('a'))
        ).toEqual(['a', 'b'])
    })

    it('defaults key scope to platform and validates project/environment ids', async () => {
        const calls: unknown[] = []
        const client = {
            access: {
                keys: {
                    create: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({
                            ...minted,
                            apiKey: {
                                ...apiKey,
                                scope: {
                                    ...apiKey.scope,
                                    type: 'platform',
                                    projectId: null,
                                    environmentId: null,
                                    projectName: null,
                                    environmentName: null,
                                },
                                ipAllowlist: [],
                            },
                        })
                    },
                },
            },
        }
        const result = await run(
            new AccessKeyCreateCommand().execute([], {
                name: 'ci',
                role: 'admin',
                expiresInDays: '7',
            }),
            client
        )
        expect(calls).toEqual([
            {
                name: 'ci',
                role: 'admin',
                expiresInDays: 7,
                scope: { type: 'platform' },
            },
        ])
        expect(result.human).toContain('Scope: platform')
        expect(result.human).toContain('Allowlist: any source')

        const missingProject = await run(
            new AccessKeyCreateCommand().execute([], {
                name: 'ci',
                role: 'admin',
                expiresInDays: '7',
                scope: 'project',
            }),
            client
        ).catch((cause: unknown) => cause)
        expect(missingProject).toBeInstanceOf(CommandUsageError)

        const missingEnvironment = await run(
            new AccessKeyCreateCommand().execute([], {
                name: 'ci',
                role: 'admin',
                expiresInDays: '7',
                scope: 'environment',
                project: 'p1',
            }),
            client
        ).catch((cause: unknown) => cause)
        expect(missingEnvironment).toBeInstanceOf(CommandUsageError)
    })

    it('rotates with omitted, overridden or cleared allowlist', async () => {
        const calls: unknown[] = []
        const rotated = {
            apiKey: {
                ...apiKey,
                id: 'k2',
                rotatedFromId: 'k1',
                rotationEndsAt: '2026-12-17T00:00:00.000Z',
            },
            key: 'dk_raw_rotated',
        }
        const client = {
            access: {
                keys: {
                    rotate: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed(rotated)
                    },
                },
            },
        }

        await run(
            new AccessKeyRotateCommand().execute([], { id: 'k1' }),
            client
        )
        await run(
            new AccessKeyRotateCommand().execute([], {
                id: 'k1',
                expiresInDays: '60',
                overlapHours: '12',
                allowCidr: ['203.0.113.0/24'],
            }),
            client
        )
        const cleared = await run(
            new AccessKeyRotateCommand().execute([], {
                id: 'k1',
                clearAllowlist: true,
            }),
            client
        )

        expect(calls).toEqual([
            { params: { id: 'k1' }, body: {} },
            {
                params: { id: 'k1' },
                body: {
                    expiresInDays: 60,
                    overlapHours: 12,
                    ipAllowlist: ['203.0.113.0/24'],
                },
            },
            { params: { id: 'k1' }, body: { ipAllowlist: [] } },
        ])
        expect(calls[0]).not.toHaveProperty('body.ipAllowlist')
        expect(cleared.human).toContain('dk_raw_rotated')
        expect(cleared.human).toContain(
            'Old key valid until: 2026-12-17T00:00:00.000Z'
        )
        expect(cleared.human).toContain('Previous: k1')

        const conflict = await run(
            new AccessKeyRotateCommand().execute([], {
                id: 'k1',
                clearAllowlist: true,
                allowCidr: ['10.0.0.0/8'],
            }),
            client
        ).catch((cause: unknown) => cause)
        expect(conflict).toBeInstanceOf(CommandUsageError)
    })

    it('revokes a key and lists allowlist summaries', async () => {
        const calls: unknown[] = []
        const client = {
            access: {
                keys: {
                    revoke: (input: unknown) => {
                        calls.push(input)
                        return Effect.succeed({ revoked: true as const })
                    },
                    list: () =>
                        Effect.succeed({
                            items: [
                                apiKey,
                                { ...apiKey, id: 'k2', ipAllowlist: [] },
                            ],
                            grantableRoles: [],
                            maxExpiryDays: 365,
                            notChecked: [],
                        }),
                },
            },
        }
        const revoked = await run(
            new AccessKeyRevokeCommand().execute([], { id: 'k1' }),
            client
        )
        expect(calls).toEqual([{ params: { id: 'k1' } }])
        expect(revoked.data).toEqual({ revoked: true })
        expect(revoked.human).toContain('Revoked API key k1')

        const keys = await run(new AccessKeysCommand().execute([], {}), client)
        expect(keys.human).toContain('allowlist 10.0.0.0/8')
        expect(keys.human).toContain('allowlist any source')
    })

    it('explains access with decision violations and condition refusal labels', async () => {
        const calls: unknown[] = []
        const client = {
            access: {
                effective: (input: unknown) => {
                    calls.push(input)
                    return Effect.succeed(explain)
                },
            },
        }
        const result = await run(
            new AccessExplainCommand().execute([], {
                subject: 'u1',
                scope: 'project',
                scopeId: 'p1',
                permission: 'project:read',
                ip: '203.0.113.7',
                environmentKind: 'production',
            }),
            client
        )

        expect(calls).toEqual([
            {
                query: {
                    subjectId: 'u1',
                    scope: 'project',
                    scopeId: 'p1',
                    permission: 'project:read',
                    requestIp: '203.0.113.7',
                    requestEnvironmentKind: 'production',
                },
            },
        ])
        expect(result.data).toBe(explain)
        expect(result.human).toContain(
            'Denied  project:read  Condition refused'
        )
        expect(result.human).toContain('Client IP unavailable')
        expect(result.human).toContain('client_ip_unavailable')
        expect(result.human).toContain('dependency request_ip')
        expect(result.human).toContain('No client IP on the request')

        await run(
            new AccessExplainCommand().execute([], {
                subject: 'u1',
                scope: 'platform',
            }),
            client
        ).catch((cause: unknown) => cause)
        const aliasCall = calls[1] as { query: { scope: string } }
        expect(aliasCall.query.scope).toBe('global')
    })

    it('surfaces a typed refusal unchanged', async () => {
        const refusal = { code: 'FORBIDDEN', message: 'not allowed' }
        const client = {
            access: {
                keys: {
                    revoke: () => Effect.fail(refusal),
                },
            },
        }
        await expect(
            run(new AccessKeyRevokeCommand().execute([], { id: 'k1' }), client)
        ).rejects.toBe(refusal)
    })
})
