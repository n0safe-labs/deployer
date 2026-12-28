import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto'

import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { WorkloadDiscoveryService } from './workload-discovery.service'
import { WorkloadIdentityService } from './workload-identity.service'
import { WorkloadExchangeError } from '../workload-identity.errors'
import {
    WorkloadDiscoveryPort,
    WorkloadIdentityStorePort,
    WorkloadMintPort,
    type WorkloadIdentityRecord,
    type WorkloadIdentityStoreReads,
    type WorkloadMintInput,
} from '../workload-identity.port'

const ISSUER = 'https://issuer.example.com'
const SUBJECT = 'repo:acme/widgets:ref:refs/heads/main'
const AUDIENCE = 'deployer'
const NOW = Math.floor(Date.now() / 1000)

const keypair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const testJwk = {
    ...(keypair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
    kid: 'test-1',
    alg: 'RS256',
}

function signJwt(claims: Record<string, unknown>): string {
    const encode = (value: unknown): string =>
        Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
    const header = { alg: 'RS256', typ: 'JWT', kid: 'test-1' }
    const signingInput = `${encode(header)}.${encode(claims)}`
    const signature = cryptoSign(
        'RSA-SHA256',
        Buffer.from(signingInput, 'utf8'),
        keypair.privateKey
    ).toString('base64url')
    return `${signingInput}.${signature}`
}

const validClaims = (over: Record<string, unknown> = {}) => ({
    iss: ISSUER,
    sub: SUBJECT,
    aud: AUDIENCE,
    exp: NOW + 600,
    iat: NOW,
    ...over,
})

function row(
    over: Partial<WorkloadIdentityRecord> = {}
): WorkloadIdentityRecord {
    return {
        id: 'wl-1',
        organizationId: 'org-1',
        issuer: ISSUER,
        subject: SUBJECT,
        audience: AUDIENCE,
        name: 'ci-main',
        projectId: '11111111-1111-4111-8111-111111111111',
        environmentId: null,
        serviceId: null,
        grantedRole: 'operator',
        allowedScopes: [],
        maxTtlSeconds: 7200,
        status: 'active',
        lastExchangedAt: null,
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...over,
    }
}

function memoryStore(rows: WorkloadIdentityRecord[]) {
    const touched: string[] = []
    const store: WorkloadIdentityStoreReads = {
        list: () => Effect.succeed(rows),
        findById: (id) =>
            Effect.succeed(
                rows.find((candidate) => candidate.id === id) ?? null
            ),
        findByIssuerSubject: (issuer, subject) =>
            Effect.succeed(
                rows.filter(
                    (candidate) =>
                        candidate.issuer === issuer &&
                        candidate.subject === subject
                )
            ),
        anyByIssuer: (issuer) =>
            Effect.succeed(
                rows.some((candidate) => candidate.issuer === issuer)
            ),
        create: () => Effect.die(new Error('unused')),
        update: () => Effect.die(new Error('unused')),
        touchExchange: (id) =>
            Effect.sync(() => {
                touched.push(id)
            }),
    }
    return { store, touched }
}

async function exchangeError(
    rows: WorkloadIdentityRecord[],
    token: string,
    input: Record<string, unknown> = {}
): Promise<string> {
    const { store } = memoryStore(rows)
    const service = new WorkloadIdentityService.live()
    const exit = await Effect.runPromiseExit(
        service.exchange({ token, ...input }).pipe(
            Effect.provideService(WorkloadIdentityStorePort, store),
            Effect.provideService(WorkloadDiscoveryPort, {
                discover: () =>
                    Effect.succeed({
                        issuer: ISSUER,
                        jwks: { keys: [testJwk] },
                    }),
            }),
            Effect.provideService(WorkloadMintPort, {
                mint: () =>
                    Effect.succeed({
                        key: 'secret-key',
                        apiKeyId: 'key-1',
                        role: 'operator',
                    }),
            }),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        ) as Effect.Effect<unknown, unknown>
    )
    expect(Exit.isFailure(exit)).toBe(true)
    if (!Exit.isFailure(exit)) return ''
    const error = Cause.squash(exit.cause)
    expect(error).toBeInstanceOf(WorkloadExchangeError)
    return (error as WorkloadExchangeError).refusalKind
}

describe('OIDC exchange', () => {
    it('mints through the port with the TTL capped at one hour and stamps the row', async () => {
        const { store, touched } = memoryStore([row()])
        const minted: WorkloadMintInput[] = []
        const service = new WorkloadIdentityService.live()
        const result = await Effect.runPromise(
            service.exchange({ token: signJwt(validClaims()) }).pipe(
                Effect.provideService(WorkloadIdentityStorePort, store),
                Effect.provideService(WorkloadDiscoveryPort, {
                    discover: () =>
                        Effect.succeed({
                            issuer: ISSUER,
                            jwks: { keys: [testJwk] },
                        }),
                }),
                Effect.provideService(WorkloadMintPort, {
                    mint: (input: WorkloadMintInput) =>
                        Effect.sync(() => {
                            minted.push(input)
                            return {
                                key: 'secret-key',
                                apiKeyId: 'key-1',
                                role: input.role,
                            }
                        }),
                }),
                Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
            ) as unknown as Effect.Effect<{
                key: string
                ttlSeconds: number
                role: string
            }>
        )
        expect(result.key).toBe('secret-key')
        // Row allows 7200 s; the exchange cap is 3600 s.
        expect(result.ttlSeconds).toBe(3600)
        expect(minted[0]).toMatchObject({
            role: 'operator',
            ttlSeconds: 3600,
            scope: {
                type: 'project',
                projectId: '11111111-1111-4111-8111-111111111111',
            },
        })
        expect(touched).toEqual(['wl-1'])
    })

    it('distinguishes unknown issuer, unknown subject and wrong audience', async () => {
        expect(
            await exchangeError(
                [],
                signJwt(validClaims({ iss: 'https://other.example.com' }))
            )
        ).toBe('unknown_issuer')
        expect(
            await exchangeError(
                [row()],
                signJwt(validClaims({ sub: 'repo:other' }))
            )
        ).toBe('unknown_subject')
        expect(
            await exchangeError(
                [row()],
                signJwt(validClaims({ aud: 'someone-else' }))
            )
        ).toBe('wrong_audience')
    })

    it('refuses an expired token and a disabled registration with distinct kinds', async () => {
        expect(
            await exchangeError(
                [row()],
                signJwt(validClaims({ exp: NOW - 3600 }))
            )
        ).toBe('expired')
        expect(
            await exchangeError(
                [row({ status: 'disabled' })],
                signJwt(validClaims())
            )
        ).toBe('identity_disabled')
        expect(
            await exchangeError(
                [row({ status: 'revoked' })],
                signJwt(validClaims())
            )
        ).toBe('identity_revoked')
    })

    it('refuses a scope beyond the row grant', async () => {
        expect(
            await exchangeError([row()], signJwt(validClaims()), {
                projectId: '22222222-2222-4222-8222-222222222222',
            })
        ).toBe('scope_beyond_grant')
        expect(
            await exchangeError([row()], signJwt(validClaims()), {
                scopes: ['deploy:production'],
            })
        ).toBe('scope_beyond_grant')
    })

    it('refuses a tampered signature', async () => {
        const token = signJwt(validClaims())
        const [head, payload] = token.split('.')
        const forged = `${String(head)}.${String(payload)}.${Buffer.from('forged').toString('base64url')}`
        expect(await exchangeError([row()], forged)).toBe('bad_signature')
    })
})

describe('registration ceiling', () => {
    const createInput = {
        issuer: ISSUER,
        subject: SUBJECT,
        audience: AUDIENCE,
        name: 'ci',
        projectId: null,
        environmentId: null,
        serviceId: null,
        grantedRole: 'admin',
        allowedScopes: [],
        maxTtlSeconds: 3600,
        expiresAt: null,
    }

    it('refuses an admin granting admin, allows superAdmin, allows admin granting viewer', async () => {
        const { store } = memoryStore([])
        let createdRole: string | null = null
        const capturingStore: WorkloadIdentityStoreReads = {
            ...store,
            create: (input) =>
                Effect.sync(() => {
                    createdRole = input.grantedRole
                    return row({ grantedRole: input.grantedRole })
                }),
        }
        const service = new WorkloadIdentityService.live()
        const attempt = (actorRole: string, grantedRole: string) =>
            Effect.runPromiseExit(
                service
                    .create(
                        { ...createInput, grantedRole },
                        {
                            userId: 'actor-1',
                            role: actorRole,
                        }
                    )
                    .pipe(
                        Effect.provideService(
                            WorkloadIdentityStorePort,
                            capturingStore
                        ),
                        Effect.provideService(ServiceClients, {} as never),
                        Effect.provideService(PlatformSecret, {
                            get: () => Effect.succeed('platform-secret'),
                            accepted: () => Effect.succeed([]),
                        } as never)
                    )
            )

        expect(Exit.isFailure(await attempt('admin', 'admin'))).toBe(true)
        expect(Exit.isSuccess(await attempt('superAdmin', 'admin'))).toBe(true)
        expect(createdRole).toBe('admin')
        expect(Exit.isSuccess(await attempt('admin', 'viewer'))).toBe(true)
        expect(createdRole).toBe('viewer')
    })
})

describe('discovery', () => {
    it('refuses a discovery document whose issuer is not the asked issuer', async () => {
        const discovery = new WorkloadDiscoveryService.live({
            fetchImpl: () =>
                Promise.resolve({
                    ok: true,
                    json: () =>
                        Promise.resolve({
                            issuer: 'https://evil.example.com',
                            jwks_uri: 'https://evil.example.com/keys',
                        }),
                }),
        })
        const exit = await Effect.runPromiseExit(discovery.discover(ISSUER))
        expect(Exit.isFailure(exit)).toBe(true)
    })

    it('caches the JWKS per issuer within the TTL', async () => {
        const fetchImpl = vi.fn((url: string) =>
            Promise.resolve(
                url.endsWith('/.well-known/openid-configuration')
                    ? {
                          ok: true,
                          json: () =>
                              Promise.resolve({
                                  issuer: ISSUER,
                                  jwks_uri: `${ISSUER}/jwks`,
                              }),
                      }
                    : {
                          ok: true,
                          json: () => Promise.resolve({ keys: [testJwk] }),
                      }
            )
        )
        const discovery = new WorkloadDiscoveryService.live({
            fetchImpl: fetchImpl,
        })
        await Effect.runPromise(
            discovery.discover(ISSUER) as Effect.Effect<unknown>
        )
        await Effect.runPromise(
            discovery.discover(ISSUER) as Effect.Effect<unknown>
        )
        expect(fetchImpl).toHaveBeenCalledTimes(2)
    })
})
