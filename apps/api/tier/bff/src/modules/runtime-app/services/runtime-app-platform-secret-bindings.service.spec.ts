import { Cause, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeAppPlatformSecretBinding,
    RuntimeAppPlatformSecretBindingCreate,
} from '@deployer/bff-contracts/modules/runtime-app/platform-secret-bindings'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type { RuntimeAppSecretGrantRow } from '@deployer/schema/global/runtime/runtime-app-secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppPlatformSecretBindingsRepository,
    type NewRuntimeAppPlatformSecretBindingRecord,
    type RuntimeAppPlatformSecretBindingOwnerRecord,
    type RuntimeAppPlatformSecretBindingRecord,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
    type RuntimeAppPlatformSecretRecord,
    type RuntimeAppPlatformSecretVersionRecord,
} from '../repositories/runtime-app-platform-secret-bindings.repository'
import {
    RuntimeAppPlatformSecretBindingConflictError,
    RuntimeAppPlatformSecretBindingInvalidError,
    RuntimeAppPlatformSecretBindingNotFoundError,
} from '../runtime-app-platform-secret-bindings.errors'

import {
    RuntimeAppPlatformSecretBindingsService,
    encodeRuntimeAppPlatformSecretBindingCursor,
} from './runtime-app-platform-secret-bindings.service'

const ORG = currentOrganizationId()
const OTHER_ORG = 'org-other'
const PROJECT = '11111111-1111-4111-8111-111111111111'
const OTHER_PROJECT = '11111111-1111-4111-8111-111111111112'
const ENV = '22222222-2222-4222-8222-222222222222'
const SVC = '33333333-3333-4333-8333-333333333333'
const SECRET_ID = '44444444-4444-4444-8444-444444444444'
const GRANT_ID = '55555555-5555-4555-8555-555555555555'
const BINDING_ID = '66666666-6666-4666-8666-666666666666'
const NOW = new Date('2026-12-16T00:00:00.000Z')

const defaultGrant: RuntimeAppSecretGrantRow = {
    id: GRANT_ID,
    organizationId: ORG,
    projectId: null,
    environmentId: null,
    serviceId: null,
    secretRef: 'platform-secret:DATABASE_URL',
    allowRead: true,
    allowRotate: true,
    allowWrite: false,
    stepUpRequired: true,
    deploymentId: null,
    pathPrefix: null,
    expiresAt: null,
    revokedAt: null,
    rotationIntervalSeconds: null,
    revision: 1,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
}

const defaultSecret: RuntimeAppPlatformSecretRecord = {
    id: SECRET_ID,
    organizationId: ORG,
    projectId: null,
    environmentId: null,
    key: 'DATABASE_URL',
    kind: 'secret',
    currentVersion: 2,
}

const defaultVersions: Record<number, RuntimeAppPlatformSecretVersionRecord> = {
    2: {
        id: '77777777-7777-4777-8777-777777777777',
        secretId: SECRET_ID,
        version: 2,
        kind: 'secret',
        status: 'active',
    },
    3: {
        id: '77777777-7777-4777-8777-777777777778',
        secretId: SECRET_ID,
        version: 3,
        kind: 'string',
        status: 'active',
    },
}

function recordFixture(
    overrides: Partial<RuntimeAppPlatformSecretBindingRecord> = {}
): RuntimeAppPlatformSecretBindingRecord {
    return {
        id: BINDING_ID,
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: ENV,
        environment: null,
        serviceId: SVC,
        deploymentId: 'dep-1',
        workloadId: null,
        grantId: GRANT_ID,
        platformSecretId: SECRET_ID,
        platformSecretKey: 'DATABASE_URL',
        versionMode: 'pinned',
        pinnedVersion: 2,
        status: 'active',
        expiresAt: null,
        rotatedAt: null,
        revision: 1,
        createdBy: 'user-1',
        revokedBy: null,
        revokedAt: null,
        metadata: {},
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

const createInput: RuntimeAppPlatformSecretBindingCreate = {
    projectId: PROJECT,
    environmentId: ENV,
    serviceId: SVC,
    deploymentId: 'dep-1',
    workloadId: null,
    grantId: GRANT_ID,
    platformSecretId: SECRET_ID,
    versionMode: 'pinned',
    pinnedVersion: 2,
    metadata: { owner: 'billing' },
}

function makeRepository(
    seed: readonly RuntimeAppPlatformSecretBindingRecord[] = [],
    options: {
        readonly services?: Record<
            string,
            RuntimeAppPlatformSecretBindingOwnerRecord | null
        >
        readonly environments?: Record<
            string,
            RuntimeAppPlatformSecretBindingOwnerRecord | null
        >
        readonly secretsById?: Record<
            string,
            RuntimeAppPlatformSecretRecord | null
        >
        readonly secretsByKey?: Record<
            string,
            RuntimeAppPlatformSecretRecord | null
        >
        readonly versions?: Record<
            number,
            RuntimeAppPlatformSecretVersionRecord | null
        >
        readonly grants?: Record<string, RuntimeAppSecretGrantRow | null>
        readonly audits?: RuntimeAppAuditEventInsert[]
    } = {}
) {
    const rows: RuntimeAppPlatformSecretBindingRecord[] = [...seed]
    const audits = options.audits ?? []
    const sealedReferences: string[] = []
    let nextId = 0
    const repository: RuntimeAppPlatformSecretBindingsRepositoryShape = {
        list: vi.fn(
            (input: {
                readonly filter: {
                    readonly serviceId?: string
                    readonly deploymentId?: string
                    readonly platformSecretId?: string
                    readonly status?: RuntimeAppPlatformSecretBinding['status']
                }
                readonly limit: number
                readonly cursor: {
                    readonly createdAt: Date
                    readonly id: string
                } | null
                readonly now: Date
            }) => {
                let filtered = rows.filter((row) => row.organizationId === ORG)
                if (input.filter.serviceId !== undefined) {
                    filtered = filtered.filter(
                        (row) => row.serviceId === input.filter.serviceId
                    )
                }
                if (input.filter.deploymentId !== undefined) {
                    filtered = filtered.filter(
                        (row) => row.deploymentId === input.filter.deploymentId
                    )
                }
                if (input.filter.platformSecretId !== undefined) {
                    filtered = filtered.filter(
                        (row) =>
                            row.platformSecretId ===
                            input.filter.platformSecretId
                    )
                }
                if (input.filter.status !== undefined) {
                    filtered = filtered.filter((row) => {
                        const status =
                            row.status === 'active' &&
                            row.expiresAt !== null &&
                            row.expiresAt.getTime() <= input.now.getTime()
                                ? 'expired'
                                : row.status
                        return status === input.filter.status
                    })
                }
                filtered = [...filtered].sort((left, right) => {
                    const diff =
                        right.createdAt.getTime() - left.createdAt.getTime()
                    if (diff !== 0) return diff
                    return right.id < left.id ? -1 : right.id > left.id ? 1 : 0
                })
                if (input.cursor !== null) {
                    const cursor = input.cursor
                    filtered = filtered.filter(
                        (row) =>
                            row.createdAt.getTime() <
                                cursor.createdAt.getTime() ||
                            (row.createdAt.getTime() ===
                                cursor.createdAt.getTime() &&
                                row.id < cursor.id)
                    )
                }
                return Effect.succeed(filtered.slice(0, input.limit))
            }
        ),
        findById: vi.fn((bindingId: string) =>
            Effect.succeed(
                rows.find(
                    (row) => row.id === bindingId && row.organizationId === ORG
                ) ?? null
            )
        ),
        findActiveDuplicate: vi.fn(
            (input: {
                readonly serviceId: string
                readonly deploymentId: string | null
                readonly platformSecretId: string
            }) =>
                Effect.succeed(
                    rows.some(
                        (row) =>
                            row.organizationId === ORG &&
                            row.status === 'active' &&
                            row.serviceId === input.serviceId &&
                            row.deploymentId === input.deploymentId &&
                            row.platformSecretId === input.platformSecretId
                    )
                )
        ),
        findServiceOwner: vi.fn((serviceId: string) =>
            Effect.succeed(
                serviceId in (options.services ?? {})
                    ? (options.services?.[serviceId] ?? null)
                    : { organizationId: ORG, projectId: PROJECT }
            )
        ),
        findEnvironmentOwner: vi.fn((environmentId: string) =>
            Effect.succeed(
                environmentId in (options.environments ?? {})
                    ? (options.environments?.[environmentId] ?? null)
                    : { organizationId: ORG, projectId: PROJECT }
            )
        ),
        findPlatformSecretById: vi.fn((id: string) =>
            Effect.succeed(
                id in (options.secretsById ?? {})
                    ? (options.secretsById?.[id] ?? null)
                    : id === SECRET_ID
                      ? defaultSecret
                      : null
            )
        ),
        findPlatformSecretByKey: vi.fn(
            (input: {
                readonly projectId: string | null
                readonly environmentId: string | null
                readonly key: string
            }) =>
                Effect.succeed(
                    input.key in (options.secretsByKey ?? {})
                        ? (options.secretsByKey?.[input.key] ?? null)
                        : input.key === 'DATABASE_URL' &&
                            input.projectId === null &&
                            input.environmentId === null
                          ? defaultSecret
                          : null
                )
        ),
        findPlatformSecretVersion: vi.fn((secretId: string, version: number) =>
            Effect.succeed(
                secretId !== SECRET_ID
                    ? null
                    : version in (options.versions ?? {})
                      ? (options.versions?.[version] ?? null)
                      : (defaultVersions[version] ?? null)
            )
        ),
        findGrantById: vi.fn((grantId: string) =>
            Effect.succeed(
                grantId in (options.grants ?? {})
                    ? (options.grants?.[grantId] ?? null)
                    : grantId === GRANT_ID
                      ? defaultGrant
                      : null
            )
        ),
        insert: vi.fn((input: NewRuntimeAppPlatformSecretBindingRecord) => {
            sealedReferences.push(input.sealedReference)
            const created: RuntimeAppPlatformSecretBindingRecord = {
                id: `88888888-8888-4888-8888-${String(++nextId).padStart(12, '0')}`,
                organizationId: ORG,
                projectId: input.projectId,
                environmentId: input.environmentId,
                environment: null,
                serviceId: input.serviceId,
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                grantId: input.grantId,
                platformSecretId: input.platformSecretId,
                platformSecretKey: input.platformSecretKey,
                versionMode: input.versionMode,
                pinnedVersion: input.pinnedVersion,
                status: 'active',
                expiresAt: input.expiresAt,
                rotatedAt: null,
                revision: 1,
                createdBy: input.createdBy,
                revokedBy: null,
                revokedAt: null,
                metadata: input.metadata,
                createdAt: input.createdAt,
                updatedAt: input.updatedAt,
            }
            rows.push(created)
            return Effect.succeed(created)
        }),
        revoke: vi.fn(
            (input: {
                readonly id: string
                readonly revokedBy: string
                readonly now: Date
            }) => {
                const index = rows.findIndex(
                    (row) =>
                        row.id === input.id &&
                        row.organizationId === ORG &&
                        row.status !== 'revoked'
                )
                const current = rows[index]
                if (current === undefined) return Effect.succeed(null)
                const updated: RuntimeAppPlatformSecretBindingRecord = {
                    ...current,
                    status: 'revoked',
                    revokedBy: input.revokedBy,
                    revokedAt: input.now,
                    updatedAt: input.now,
                    revision: current.revision + 1,
                }
                rows[index] = updated
                return Effect.succeed(updated)
            }
        ),
        recordAudit: vi.fn((event: RuntimeAppAuditEventInsert) => {
            audits.push(event)
            return Effect.succeed(undefined)
        }),
    }
    return { repository, rows, audits, sealedReferences }
}

function makeService(
    repository: RuntimeAppPlatformSecretBindingsRepositoryShape
) {
    const service = new RuntimeAppPlatformSecretBindingsService.live()
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeAppPlatformSecretBindingsRepository | DatabasePort
        >
    ) =>
        Effect.runPromise(
            Effect.exit(
                effect.pipe(
                    Effect.provideService(
                        RuntimeAppPlatformSecretBindingsRepository,
                        repository
                    ),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        )
    return { service, run }
}

function failureOf(
    exit: Awaited<ReturnType<ReturnType<typeof makeService>['run']>> & {
        readonly _tag: string
    }
) {
    if (exit._tag !== 'Failure') throw new Error('Expected failure')
    return Cause.squash(
        (exit as { readonly cause: Cause.Cause<unknown> }).cause
    )
}

describe('RuntimeAppPlatformSecretBindingsService.create', () => {
    it('creates a pinned binding with a sealed reference and value-free audit', async () => {
        const { repository, audits, sealedReferences, rows } = makeRepository()
        const { service, run } = makeService(repository)
        const result = await run(service.create('user-1', createInput, NOW))
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value).toMatchObject({
            organizationId: ORG,
            projectId: PROJECT,
            environmentId: ENV,
            serviceId: SVC,
            deploymentId: 'dep-1',
            grantId: GRANT_ID,
            platformSecretId: SECRET_ID,
            platformSecretKey: 'DATABASE_URL',
            versionMode: 'pinned',
            pinnedVersion: 2,
            status: 'active',
            revision: 1,
            createdBy: 'user-1',
        })
        expect(result.value).not.toHaveProperty('sealedReference')
        expect(sealedReferences).toEqual([
            `platform-secret:${SECRET_ID}:v2:DATABASE_URL`,
        ])
        expect(rows).toHaveLength(1)
        const audit = audits.find(
            (event) => event.action === 'platform_secret_binding.create'
        )
        expect(audit).toMatchObject({
            organizationId: ORG,
            resourceType: 'platform_secret_binding',
            outcome: 'allowed',
            metadata: {
                actorUserId: 'user-1',
                platformSecretId: SECRET_ID,
                platformSecretKey: 'DATABASE_URL',
                versionMode: 'pinned',
                pinnedVersion: 2,
            },
        })
        expect(JSON.stringify(audit)).not.toContain('platform-secret:')
        expect(JSON.stringify(audit)).not.toContain('sealed')
    })

    it('refuses a grant whose ref does not cover the bound platform secret and audits denial', async () => {
        const { repository, rows, audits } = makeRepository([], {
            grants: {
                [GRANT_ID]: {
                    ...defaultGrant,
                    secretRef: 'platform-secret:OTHER_SECRET',
                },
            },
        })
        const { service, run } = makeService(repository)
        const result = await run(service.create('user-1', createInput, NOW))
        expect(result._tag).toBe('Failure')
        expect(failureOf(result)).toBeInstanceOf(
            RuntimeAppPlatformSecretBindingInvalidError
        )
        expect(
            (
                failureOf(result) as RuntimeAppPlatformSecretBindingInvalidError
            ).publicMessage()
        ).toContain('does not cover')
        expect(rows).toHaveLength(0)
        expect(audits).toHaveLength(1)
        expect(audits[0]).toMatchObject({
            action: 'platform_secret_binding.create',
            resourceType: 'platform_secret_binding',
            outcome: 'denied',
            reason: 'grant_denied',
            metadata: {
                actorUserId: 'user-1',
                grantId: GRANT_ID,
                platformSecretId: SECRET_ID,
                platformSecretKey: 'DATABASE_URL',
            },
        })
        expect(JSON.stringify(audits)).not.toContain('sealed')
        expect(JSON.stringify(audits)).not.toContain('platform-secret:')
    })

    it('accepts a grant pathPrefix covering the platform secret ref', async () => {
        const { repository, rows } = makeRepository([], {
            grants: {
                [GRANT_ID]: {
                    ...defaultGrant,
                    secretRef: 'platform-secret:OTHER',
                    pathPrefix: 'platform-secret:DATA',
                },
            },
        })
        const { service, run } = makeService(repository)
        const result = await run(service.create('user-1', createInput, NOW))
        expect(result._tag).toBe('Success')
        expect(rows).toHaveLength(1)
    })

    it('resolves the secret by org+scope key and latest mode uses currentVersion', async () => {
        const { repository, sealedReferences } = makeRepository([], {
            secretsByKey: {
                ORG_KEY: {
                    id: SECRET_ID,
                    organizationId: ORG,
                    projectId: null,
                    environmentId: null,
                    key: 'ORG_KEY',
                    kind: 'string',
                    currentVersion: 3,
                },
            },
            grants: {
                [GRANT_ID]: {
                    ...defaultGrant,
                    secretRef: 'platform-secret:ORG_KEY',
                },
            },
        })
        const { service, run } = makeService(repository)
        const result = await run(
            service.create(
                'user-1',
                {
                    serviceId: SVC,
                    grantId: GRANT_ID,
                    platformSecretKey: 'ORG_KEY',
                    versionMode: 'latest',
                },
                NOW
            )
        )
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value).toMatchObject({
            platformSecretKey: 'ORG_KEY',
            versionMode: 'latest',
            pinnedVersion: null,
        })
        expect(sealedReferences).toEqual([
            `platform-secret:${SECRET_ID}:vlatest:ORG_KEY`,
        ])
    })

    it('rejects bad references, scopes, versions, grants and expiry', async () => {
        const scenarios: {
            name: string
            input: RuntimeAppPlatformSecretBindingCreate
            options?: Parameters<typeof makeRepository>[1]
        }[] = [
            {
                name: 'environment without project',
                input: { ...createInput, projectId: null },
            },
            {
                name: 'foreign service',
                input: createInput,
                options: {
                    services: {
                        [SVC]: {
                            organizationId: OTHER_ORG,
                            projectId: PROJECT,
                        },
                    },
                },
            },
            {
                name: 'service in other project',
                input: createInput,
                options: {
                    services: {
                        [SVC]: {
                            organizationId: ORG,
                            projectId: OTHER_PROJECT,
                        },
                    },
                },
            },
            {
                name: 'environment in other project',
                input: createInput,
                options: {
                    environments: {
                        [ENV]: {
                            organizationId: ORG,
                            projectId: OTHER_PROJECT,
                        },
                    },
                },
            },
            {
                name: 'missing platform secret',
                input: {
                    ...createInput,
                    platformSecretId: '99999999-9999-4999-8999-999999999999',
                },
            },
            {
                name: 'retired version',
                input: { ...createInput, pinnedVersion: 1 },
                options: {
                    versions: {
                        1: {
                            id: '77777777-7777-4777-8777-777777777771',
                            secretId: SECRET_ID,
                            version: 1,
                            kind: 'secret',
                            status: 'retired',
                        },
                    },
                },
            },
            {
                name: 'missing version',
                input: { ...createInput, pinnedVersion: 9 },
            },
            {
                name: 'missing grant',
                input: {
                    ...createInput,
                    grantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                },
            },
            {
                name: 'revoked grant',
                input: createInput,
                options: {
                    grants: {
                        [GRANT_ID]: { ...defaultGrant, revokedAt: NOW },
                    },
                },
            },
            {
                name: 'grant scoped to other service',
                input: createInput,
                options: {
                    grants: {
                        [GRANT_ID]: {
                            ...defaultGrant,
                            serviceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                        },
                    },
                },
            },
            {
                name: 'past expiry',
                input: {
                    ...createInput,
                    expiresAt: '2026-12-15T00:00:00.000Z',
                },
            },
        ]
        for (const scenario of scenarios) {
            const { repository, rows } = makeRepository([], scenario.options)
            const { service, run } = makeService(repository)
            const result = await run(
                service.create('user-1', scenario.input, NOW)
            )
            expect(result._tag, scenario.name).toBe('Failure')
            expect(failureOf(result), scenario.name).toBeInstanceOf(
                RuntimeAppPlatformSecretBindingInvalidError
            )
            expect(rows, scenario.name).toHaveLength(0)
        }
    })

    it('refuses duplicate active bindings with a conflict', async () => {
        const { repository } = makeRepository([recordFixture()])
        const { service, run } = makeService(repository)
        const result = await run(service.create('user-1', createInput, NOW))
        expect(result._tag).toBe('Failure')
        expect(failureOf(result)).toBeInstanceOf(
            RuntimeAppPlatformSecretBindingConflictError
        )
    })
})

describe('RuntimeAppPlatformSecretBindingsService list/get/revoke', () => {
    it('lists tenant rows with computed expiry and cursor pagination, hiding sealed refs', async () => {
        const rows = [
            recordFixture({
                id: '66666666-6666-4666-8666-666666666661',
                createdAt: new Date('2026-12-15T00:00:00.000Z'),
            }),
            recordFixture({
                id: '66666666-6666-4666-8666-666666666662',
                createdAt: new Date('2026-12-15T00:00:01.000Z'),
                expiresAt: new Date('2026-12-15T00:00:02.000Z'),
            }),
            recordFixture({
                id: '66666666-6666-4666-8666-666666666663',
                createdAt: new Date('2026-12-15T00:00:03.000Z'),
            }),
            recordFixture({
                id: '66666666-6666-4666-8666-666666666664',
                organizationId: OTHER_ORG,
            }),
        ]
        const { repository } = makeRepository(rows)
        const { service, run } = makeService(repository)
        const first = await run(service.list({ limit: 2 }))
        expect(first._tag).toBe('Success')
        if (first._tag !== 'Success') return
        expect(first.value.bindings).toHaveLength(2)
        expect(first.value.bindings[1]).toMatchObject({
            status: 'expired',
        })
        expect(first.value.nextCursor).not.toBeNull()
        expect(JSON.stringify(first.value)).not.toContain('sealedReference')
        expect(JSON.stringify(first.value)).not.toContain('platform-secret:')

        const firstCursor = first.value.nextCursor
        if (firstCursor === null) throw new Error('Expected next cursor')
        const second = await run(
            service.list({
                limit: 2,
                cursor: firstCursor,
            })
        )
        expect(second._tag).toBe('Success')
        if (second._tag === 'Success') {
            const firstRow = rows[0]
            if (firstRow === undefined) throw new Error('Expected row')
            expect(second.value.bindings.map((b) => b.id)).toEqual([
                firstRow.id,
            ])
            expect(second.value.nextCursor).toBeNull()
        }

        const secondRow = rows[1]
        if (secondRow === undefined) throw new Error('Expected row')
        const encoded = encodeRuntimeAppPlatformSecretBindingCursor({
            createdAt: secondRow.createdAt,
            id: secondRow.id,
        })
        expect(
            (await run(service.list({ limit: 2, cursor: encoded })))._tag
        ).toBe('Success')
        const badCursor = await run(
            service.list({ limit: 2, cursor: 'bad-cursor' })
        )
        expect(badCursor._tag).toBe('Failure')
        expect(failureOf(badCursor)).toBeInstanceOf(
            RuntimeAppPlatformSecretBindingInvalidError
        )
    })

    it('gets own binding, hides cross-tenant ids and revokes idempotently', async () => {
        const { repository, audits, rows } = makeRepository([
            recordFixture(),
            recordFixture({
                id: '66666666-6666-4666-8666-666666666699',
                organizationId: OTHER_ORG,
            }),
        ])
        const { service, run } = makeService(repository)
        const got = await run(service.get(BINDING_ID))
        expect(got._tag).toBe('Success')
        if (got._tag === 'Success') {
            expect(got.value.id).toBe(BINDING_ID)
            expect(got.value).not.toHaveProperty('sealedReference')
        }
        const missing = await run(
            service.get('66666666-6666-4666-8666-666666666699')
        )
        expect(missing._tag).toBe('Failure')
        expect(failureOf(missing)).toBeInstanceOf(
            RuntimeAppPlatformSecretBindingNotFoundError
        )

        const revoked = await run(
            service.revoke(
                'user-2',
                BINDING_ID,
                { reason: 'rotated by operator' },
                NOW
            )
        )
        expect(revoked._tag).toBe('Success')
        if (revoked._tag !== 'Success') return
        expect(revoked.value).toMatchObject({
            status: 'revoked',
            revision: 2,
        })
        expect(rows[0]).toMatchObject({
            status: 'revoked',
            revokedBy: 'user-2',
            revokedAt: NOW,
            revision: 2,
        })
        const audit = audits.find(
            (event) => event.action === 'platform_secret_binding.revoke'
        )
        expect(audit).toMatchObject({
            organizationId: ORG,
            resourceId: BINDING_ID,
            outcome: 'allowed',
            reason: 'rotated by operator',
            metadata: {
                actorUserId: 'user-2',
                revision: 2,
                reason: 'rotated by operator',
            },
        })

        const revokeAgain = await run(
            service.revoke('user-3', BINDING_ID, {}, NOW)
        )
        expect(revokeAgain._tag).toBe('Success')
        if (revokeAgain._tag === 'Success') {
            expect(revokeAgain.value).toMatchObject({
                status: 'revoked',
                revision: 2,
            })
        }
        expect(
            audits.filter(
                (event) => event.action === 'platform_secret_binding.revoke'
            )
        ).toHaveLength(1)

        const foreignRevoke = await run(
            service.revoke(
                'user-1',
                '66666666-6666-4666-8666-666666666699',
                {},
                NOW
            )
        )
        expect(foreignRevoke._tag).toBe('Failure')
        expect(failureOf(foreignRevoke)).toBeInstanceOf(
            RuntimeAppPlatformSecretBindingNotFoundError
        )
    })
})
