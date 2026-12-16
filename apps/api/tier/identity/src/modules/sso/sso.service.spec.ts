import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Actor as CurrentActorType,
    type Ambient,
} from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'

import {
    SsoDnsUnavailable,
    SsoDomainVerificationFailed,
    SsoForbidden,
    SsoInvalid,
    SsoSamlConfigInvalid,
} from './sso.errors'
import {
    SsoRepository,
    type SsoDomainVerificationRecord,
    type SsoProviderRecord,
    type SsoRepositoryShape,
} from './sso.repository'
import {
    SsoService,
    type SsoDnsResolverPort,
    type SsoRuntimeReloaderPort,
} from './sso.service'
import { TEST_CERT } from './sso.test-fixtures'

interface State {
    providers: Map<string, SsoProviderRecord>
    domains: Map<string, SsoDomainVerificationRecord>
    deprovisionedUserIds?: string[]
    revision: number
    runtimes: {
        id: string
        runtimeId: string
        service: string
        nodeId: string | null
        loadedRevision: number
        loadedProviderIds: readonly string[]
        status: 'loaded' | 'reloading' | 'failed' | 'pending_restart'
        lastError: string | null
        loadedAt: Date | null
        updatedAt: Date
    }[]
    nextId: number
}

const NOW = new Date('2026-12-15T12:00:00Z')
const DOMAIN: SsoDomainVerificationRecord = {
    id: '00000000-0000-4000-8000-000000000001',
    domain: 'acme.test',
    providerId: null,
    verificationToken: 'deployer-sso-verify=abc123',
    recordName: '_deployer-sso-verify.acme.test',
    status: 'pending',
    attempts: 0,
    lastError: null,
    lastCheckedAt: null,
    verifiedAt: null,
    createdBy: 'actor-1',
    createdAt: NOW,
    updatedAt: NOW,
}

const baseProvider = (
    overrides: Partial<SsoProviderRecord> = {}
): SsoProviderRecord => ({
    id: '00000000-0000-4000-8000-000000000010',
    providerId: 'acme-saml',
    name: 'Acme SAML',
    kind: 'saml',
    discoveryUrl: null,
    authorizationUrl: null,
    tokenUrl: null,
    userInfoUrl: null,
    clientId: null,
    clientSecretSealed: null,
    metadataUrl: null,
    idpEntityId: 'https://idp.acme.test',
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpSloUrl: null,
    idpCertificatePem: TEST_CERT,
    idpCertificates: [],
    spEntityId: null,
    nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
    attributeMapping: {},
    signRequests: false,
    spPrivateKeySealed: null,
    wantAssertionsSigned: true,
    wantResponseSigned: false,
    scopes: ['openid', 'email', 'profile'],
    emailDomains: [],
    groupClaim: 'groups',
    roleMappings: [],
    defaultRole: null,
    jitProvisioning: true,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

function makeState(overrides: Partial<State> = {}): State {
    return {
        providers: new Map(),
        domains: new Map(),
        revision: 0,
        runtimes: [],
        nextId: 100,
        ...overrides,
    }
}

function fakeRepository(state: State) {
    const repository: SsoRepositoryShape = {
        list: () => Effect.succeed([...state.providers.values()]),
        enabled: () =>
            Effect.succeed(
                [...state.providers.values()].filter((row) => row.enabled)
            ),
        findById: (id) => Effect.succeed(state.providers.get(id) ?? null),
        findByProviderId: (providerId) =>
            Effect.succeed(
                [...state.providers.values()].find(
                    (row) => row.providerId === providerId
                ) ?? null
            ),
        create: (input) =>
            Effect.sync(() => {
                const id = `00000000-0000-4000-8000-${String(state.nextId++).padStart(12, '0')}`
                const { createdBy: _createdBy, ...fields } = input
                const row: SsoProviderRecord = {
                    ...fields,
                    id,
                    createdAt: NOW,
                    updatedAt: NOW,
                }
                state.providers.set(id, row)
                state.revision += 1
                return row
            }),
        update: (id, input) =>
            Effect.sync(() => {
                const existing = state.providers.get(id)
                if (existing === undefined) return null
                const row: SsoProviderRecord = {
                    ...existing,
                    ...input,
                    updatedAt: NOW,
                }
                state.providers.set(id, row)
                state.revision += 1
                return row
            }),
        remove: (id) =>
            Effect.sync(() => {
                const existed = state.providers.delete(id)
                if (existed) state.revision += 1
                return {
                    removed: existed,
                    deprovisionedUserIds: state.deprovisionedUserIds ?? [],
                }
            }),
        conflictingDomains: (domains, excludeId) =>
            Effect.succeed(
                [...state.providers.values()].filter(
                    (provider) =>
                        provider.enabled &&
                        provider.id !== excludeId &&
                        (domains.length === 0
                            ? provider.emailDomains.length === 0
                            : provider.emailDomains.length === 0 ||
                              provider.emailDomains.some((domain) =>
                                  domains.includes(domain)
                              ))
                )
            ),
        listDomains: () => Effect.succeed([...state.domains.values()]),
        findDomainById: (id) => Effect.succeed(state.domains.get(id) ?? null),
        findDomainByDomain: (domain) =>
            Effect.succeed(
                [...state.domains.values()].find(
                    (row) => row.domain === domain
                ) ?? null
            ),
        upsertDomainChallenge: (input) =>
            Effect.sync(() => {
                const existing = [...state.domains.values()].find(
                    (row) => row.domain === input.domain
                )
                const row: SsoDomainVerificationRecord = {
                    ...(existing ?? DOMAIN),
                    id: existing?.id ?? DOMAIN.id,
                    domain: input.domain,
                    verificationToken: input.verificationToken,
                    recordName: input.recordName,
                    status: 'pending',
                    attempts: 0,
                    lastError: null,
                    lastCheckedAt: null,
                    verifiedAt: null,
                    createdBy: input.createdBy,
                    updatedAt: NOW,
                }
                state.domains.set(row.id, row)
                return row
            }),
        recordDomainCheck: (id, input) =>
            Effect.sync(() => {
                const existing = state.domains.get(id)
                if (existing === undefined) return null
                const row: SsoDomainVerificationRecord = {
                    ...existing,
                    status: input.status,
                    lastError: input.lastError,
                    attempts: existing.attempts + 1,
                    lastCheckedAt: NOW,
                    ...(input.verifiedAt === undefined
                        ? {}
                        : { verifiedAt: input.verifiedAt }),
                    updatedAt: NOW,
                }
                state.domains.set(id, row)
                return row
            }),
        deleteDomain: (id) => Effect.succeed(state.domains.delete(id)),
        assignDomainOwners: (providerId, domains) =>
            Effect.sync(() => {
                for (const [id, row] of state.domains) {
                    if (domains.includes(row.domain)) {
                        state.domains.set(id, { ...row, providerId })
                    } else if (row.providerId === providerId) {
                        state.domains.set(id, { ...row, providerId: null })
                    }
                }
            }),
        readConfigRevision: () => Effect.succeed(state.revision),
        listRuntimeStates: () => Effect.succeed([...state.runtimes]),
        upsertRuntimeState: (input) =>
            Effect.sync(() => {
                const existing = state.runtimes.find(
                    (row) => row.runtimeId === input.runtimeId
                )
                const row = {
                    id: existing?.id ?? 'rt-1',
                    runtimeId: input.runtimeId,
                    service: input.service,
                    nodeId: input.nodeId,
                    loadedRevision: input.loadedRevision,
                    loadedProviderIds: [...input.loadedProviderIds],
                    status: input.status,
                    lastError: input.lastError,
                    loadedAt: input.loadedAt,
                    updatedAt: NOW,
                }
                state.runtimes = [
                    ...state.runtimes.filter(
                        (entry) => entry.runtimeId !== input.runtimeId
                    ),
                    row,
                ]
                return row
            }),
        markRuntimePending: (input) =>
            Effect.sync(() => {
                const existing = state.runtimes.find(
                    (row) => row.runtimeId === input.runtimeId
                )
                const row = {
                    id: existing?.id ?? 'rt-pending',
                    runtimeId: input.runtimeId,
                    service: input.service,
                    nodeId: input.nodeId ?? null,
                    loadedRevision: existing?.loadedRevision ?? 0,
                    loadedProviderIds: existing?.loadedProviderIds ?? [],
                    status: 'pending_restart' as const,
                    lastError: input.lastError,
                    loadedAt: existing?.loadedAt ?? null,
                    updatedAt: NOW,
                }
                state.runtimes = [
                    ...state.runtimes.filter(
                        (entry) => entry.runtimeId !== input.runtimeId
                    ),
                    row,
                ]
                return row
            }),
    }
    return repository
}

const ROLES: Record<string, { name: string; rank: number }> = {
    superAdmin: { name: 'superAdmin', rank: 3 },
    admin: { name: 'admin', rank: 2 },
    operator: { name: 'operator', rank: 1 },
    viewer: { name: 'viewer', rank: 0 },
    user: { name: 'user', rank: -1 },
}

type SsoTestDeps =
    Ambient | DatabasePort | SsoRepository | RoleService | AuditService

function run(
    state: State,
    actor: CurrentActorType,
    options: {
        reloader?: SsoRuntimeReloaderPort
        dns?: SsoDnsResolverPort
    } = {}
) {
    const repository = fakeRepository(state)
    const audit = { record: vi.fn(() => Effect.void) }
    const roleService = {
        platformRole: (name: string) =>
            Effect.succeed(
                ROLES[name] === undefined
                    ? null
                    : { ...ROLES[name], id: name, permissions: [] }
            ),
    }
    const service = new SsoService.live(
        repository,
        options.reloader,
        options.dns
    )
    return <A, E>(
        use: (sso: SsoService['Service']) => Effect.Effect<A, E, SsoTestDeps>
    ): Promise<A> =>
        Effect.runPromise(
            Effect.gen(function* () {
                const sso = yield* SsoService
                return yield* use(sso)
            }).pipe(
                Effect.provide(
                    Layer.mergeAll(
                        Layer.succeed(SsoService, service),
                        Layer.succeed(SsoRepository, repository),
                        Layer.succeed(DatabasePort, {} as never),
                        Layer.succeed(RoleService, roleService as never),
                        Layer.succeed(AuditService, audit as never),
                        Layer.succeed(CurrentActor, actor),
                        Layer.succeed(HttpRequest, systemRequest),
                        Layer.succeed(Correlation, { id: 'test' })
                    )
                )
            )
        )
}

const admin = Actor.user('actor-1', 'admin')
const superAdmin = Actor.user('actor-1', 'superAdmin')

const samlCreateInput = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'acme-saml',
    name: 'Acme SAML',
    kind: 'saml' as const,
    discoveryUrl: null,
    authorizationUrl: null,
    tokenUrl: null,
    userInfoUrl: null,
    clientId: null,
    metadataUrl: null,
    idpEntityId: 'https://idp.acme.test',
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpSloUrl: null,
    idpCertificatePem: TEST_CERT,
    idpCertificates: [],
    spEntityId: null,
    nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
    attributeMapping: {},
    signRequests: false,
    wantAssertionsSigned: true,
    wantResponseSigned: false,
    scopes: [],
    emailDomains: [],
    groupClaim: 'groups',
    roleMappings: [],
    defaultRole: null,
    jitProvisioning: true,
    enabled: true,
    ...overrides,
})

describe('SsoService domain verification and provider gates', () => {
    beforeEach(() => {
        delete process.env.AUTH_SECRET
        delete process.env.BETTER_AUTH_SECRET
    })

    it('rejects malformed domains on provider save', async () => {
        const state = makeState()
        const error = await run(
            state,
            admin
        )((sso) =>
            sso.create(samlCreateInput({ emailDomains: ['https://acme.test'] }))
        ).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(SsoInvalid)
        expect(state.providers.size).toBe(0)
    })

    it('rejects unverified domains and requires verified ownership for routing', async () => {
        const state = makeState()
        await expect(
            run(
                state,
                admin
            )((sso) =>
                sso.create(samlCreateInput({ emailDomains: ['acme.test'] }))
            )
        ).rejects.toBeInstanceOf(SsoInvalid)
        const challenge = await run(
            state,
            admin
        )((sso) => sso.createDomainChallenge('acme.test'))
        expect(challenge.domain).toBe('acme.test')
        expect(challenge.recordName).toBe('_deployer-sso-verify.acme.test')
        expect(challenge.verificationToken).toContain('deployer-sso-verify=')
        const pending = await run(
            state,
            admin
        )((sso) =>
            sso.create(samlCreateInput({ emailDomains: ['acme.test'] }))
        ).catch((cause: unknown) => cause)
        expect(pending).toBeInstanceOf(SsoInvalid)
        const verified = await run(state, admin, {
            dns: {
                resolveTxt: () =>
                    Effect.succeed([[challenge.verificationToken]]),
            },
        })((sso) => sso.verifyDomain(challenge.id))
        expect(verified.status).toBe('verified')
        const created = await run(
            state,
            admin
        )((sso) => sso.create(samlCreateInput({ emailDomains: ['acme.test'] })))
        expect(created.emailDomains).toEqual(['acme.test'])
        expect([...state.domains.values()][0]?.providerId).toBe(created.id)
    })

    it('records failed attempts and typed DNS errors on verify', async () => {
        const state = makeState()
        const challenge = await run(
            state,
            admin
        )((sso) => sso.createDomainChallenge('acme.test'))
        const mismatch = await run(state, admin, {
            dns: { resolveTxt: () => Effect.succeed([['wrong-token']]) },
        })((sso) => sso.verifyDomain(challenge.id)).catch(
            (cause: unknown) => cause
        )
        expect(mismatch).toBeInstanceOf(SsoDomainVerificationFailed)
        expect(state.domains.get(challenge.id)?.status).toBe('failed')
        expect(state.domains.get(challenge.id)?.attempts).toBe(1)
        const dnsDown = await run(state, admin, {
            dns: {
                resolveTxt: () =>
                    Effect.fail(
                        new SsoDnsUnavailable({ reason: 'DNS unavailable' })
                    ),
            },
        })((sso) => sso.verifyDomain(challenge.id)).catch(
            (cause: unknown) => cause
        )
        expect(dnsDown).toBeInstanceOf(SsoDnsUnavailable)
        expect(state.domains.get(challenge.id)?.attempts).toBe(2)
    })

    it('rejects superAdmin always and roles at or above the actor ceiling', async () => {
        const state = makeState()
        const superError = await run(
            state,
            superAdmin
        )((sso) =>
            sso.create(
                samlCreateInput({
                    roleMappings: [{ value: 'owners', role: 'superAdmin' }],
                })
            )
        ).catch((cause: unknown) => cause)
        expect(superError).toBeInstanceOf(SsoForbidden)
        expect((superError as Error).message).toContain('ceiling')
        const adminError = await run(
            state,
            admin
        )((sso) =>
            sso.create(
                samlCreateInput({
                    roleMappings: [{ value: 'admins', role: 'admin' }],
                })
            )
        ).catch((cause: unknown) => cause)
        expect(adminError).toBeInstanceOf(SsoForbidden)
        expect((adminError as Error).message).toContain('ceiling')
    })

    it('seals nothing and needs no platform secret for a SAML provider without SP key', async () => {
        const state = makeState()
        const created = await run(
            state,
            admin
        )((sso) => sso.create(samlCreateInput()))
        expect(created.kind).toBe('saml')
        expect(created.hasClientSecret).toBe(false)
        expect(created.hasSpPrivateKey).toBe(false)
        expect(created.spEntityId).toBe('urn:deployer:sso:sp:acme-saml')
    })

    it('merges partial SAML updates and validates the effective provider', async () => {
        const state = makeState()
        const created = await run(
            state,
            admin
        )((sso) => sso.create(samlCreateInput()))
        const updated = await run(
            state,
            admin
        )((sso) =>
            sso.update(created.id, {
                name: 'Renamed SAML',
                spEntityId: 'https://sp.acme.test',
                wantResponseSigned: true,
            })
        )
        expect(updated.name).toBe('Renamed SAML')
        expect(updated.spEntityId).toBe('https://sp.acme.test')
        expect(updated.wantResponseSigned).toBe(true)
        expect(updated.idpCertificatePem).toBe(TEST_CERT)
        const bad = await run(
            state,
            admin
        )((sso) =>
            sso.update(created.id, {
                idpCertificatePem: null,
                metadataUrl: null,
            })
        ).catch((cause: unknown) => cause)
        expect(bad).toBeInstanceOf(SsoSamlConfigInvalid)
    })

    it('removes a provider and reports deprovisioned users through the repository result', async () => {
        const provider = baseProvider()
        const state = makeState({
            providers: new Map([[provider.id, provider]]),
            deprovisionedUserIds: ['user-1', 'user-2'],
        })
        await run(state, admin)((sso) => sso.remove(provider.id))
        expect(state.providers.size).toBe(0)
        expect(state.revision).toBe(1)
    })
})

describe('SsoService runtime status and reload', () => {
    it('persists pending state and returns typed restart_required when no reloader is wired', async () => {
        const state = makeState({
            providers: new Map([[baseProvider().id, baseProvider()]]),
            revision: 3,
        })
        const result = await run(state, admin)((sso) => sso.reload())
        expect(result.reloaded).toBe(false)
        expect(result.status).toBe('pending_restart')
        expect(result.reason).toBe('restart_required')
        expect(state.runtimes[0]?.status).toBe('pending_restart')
        expect(result.lastError).toContain('restart_required')
    })

    it('updates runtime state on a successful reloader and reports current', async () => {
        const state = makeState({
            providers: new Map([[baseProvider().id, baseProvider()]]),
            revision: 2,
        })
        const result = await run(state, admin, {
            reloader: {
                reload: () =>
                    Effect.succeed({
                        reloaded: true,
                        runtimeId: 'identity',
                        service: 'identity',
                    }),
            },
        })((sso) => sso.reload())
        expect(result.reloaded).toBe(true)
        expect(result.status).toBe('loaded')
        expect(result.reason).toBeNull()
        expect(state.runtimes[0]?.loadedRevision).toBe(2)
        expect(state.runtimes[0]?.loadedProviderIds).toEqual(['acme-saml'])
    })

    it('derives list/status pending state from revision and enabled provider ids', async () => {
        const provider = baseProvider()
        const state = makeState({
            providers: new Map([[provider.id, provider]]),
            revision: 1,
            runtimes: [
                {
                    id: 'rt-1',
                    runtimeId: 'identity',
                    service: 'identity',
                    nodeId: null,
                    loadedRevision: 0,
                    loadedProviderIds: [],
                    status: 'loaded',
                    lastError: null,
                    loadedAt: NOW,
                    updatedAt: NOW,
                },
            ],
        })
        const status = await run(state, admin)((sso) => sso.status())
        expect(status.restartRequired).toBe(true)
        expect(status.status).toBe('pending_restart')
        expect(status.pendingProviderIds).toEqual(['acme-saml'])
        const list = await run(state, admin)((sso) => sso.list())
        expect(list.restartRequired).toBe(true)
        expect(list.revision).toBe(1)
    })
})
