import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    resolvePreviewPolicy,
    type PreviewPolicy,
} from '@deployer/runtime-contracts'
import {
    previewAccessStates,
    previewProtectionBindings,
    pullRequestPreviews,
    type PreviewAccessStateRow,
    type PreviewProtectionBindingRow,
    type PullRequestPreviewRow,
} from '@deployer/schema/global/platform/preview-environment'
import { services } from '@deployer/schema/global/project/deployment'
import {
    traefikDomainRoutes,
    traefikServiceConfigs,
} from '@deployer/schema/global/traefik/index'
import { middlewareDefinitions } from '@deployer/schema/global/traefik/ingress'

import { FleetDb } from '@/core/database/fleet-db'

import {
    attachMiddlewareToRouteValue,
    bindPreviewProtectionRoute,
    enforcePreviewProtection,
    generatePreviewProtectionTokenHash,
    hashPreviewProtectionToken,
    validatePreviewProtectionMiddleware,
    verifyPreviewProtectionToken,
} from './preview-protection.adapter'
import {
    PreviewProtectionService,
    toPreviewAccessStateView,
} from './preview-protection.service'

const NOW = new Date('2026-06-01T00:00:00Z')
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const PREVIEW_ID = '11111111-1111-4111-8111-111111111111'

function makePreview(
    overrides: Partial<PullRequestPreviewRow> = {}
): PullRequestPreviewRow {
    return {
        id: PREVIEW_ID,
        connectionId: 'connection-1',
        provider: 'github',
        repositoryExternalId: '42',
        repositoryFullName: 'acme/app',
        repositoryUrl: 'https://github.com/acme/app.git',
        pullRequestNumber: 7,
        headSha: 'head-sha',
        headBranch: 'feat/x',
        baseBranch: 'main',
        baseSha: 'base-sha',
        serviceId: SERVICE_ID,
        projectId: PROJECT_ID,
        environmentName: 'preview',
        status: 'queued',
        statusDetail: null,
        previewName: 'pr-7-22222222',
        previewDomain: 'pr-7.example.com',
        previewUrl: 'https://pr-7.example.com',
        deploymentId: null,
        legacyPreviewId: null,
        ttlAt: null,
        closedAt: null,
        deliveryId: 'delivery-1',
        lastDeliveryId: 'delivery-1',
        metadata: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function binding(
    overrides: Partial<PreviewProtectionBindingRow> = {}
): PreviewProtectionBindingRow {
    return {
        id: 'binding-1',
        serviceId: SERVICE_ID,
        projectId: PROJECT_ID,
        mode: 'sign-in',
        authProviderRef: 'sso',
        middlewareDefinitionId: 'mw-1',
        middlewareName: 'preview-auth',
        routerName: 'preview-sign-in-22222222',
        tokenHash: null,
        tokenStatus: 'active',
        enabled: true,
        createdBy: 'actor-1',
        updatedBy: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function middlewareDef(
    overrides: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        id: 'mw-1',
        name: 'preview-auth',
        kind: 'forwardAuth',
        kindVersion: 1,
        scopeKind: 'global',
        groupId: null,
        serviceId: null,
        owner: 'operator',
        description: null,
        config: {
            address: 'https://auth.example.com/verify',
            trustForwardHeader: true,
        },
        enabled: true,
        rowVersion: 1,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function routeRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'route-1',
        configId: 'config-1',
        hostRule: 'Host(`pr-7.example.com`)',
        pathRule: null,
        method: null,
        headers: null,
        priority: 50,
        entryPoint: 'websecure',
        middleware: null,
        isActive: true,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function fakeDb(config: {
    readonly selects?: readonly {
        readonly table: unknown
        readonly rows: readonly unknown[]
    }[]
    readonly insertRows?: readonly Record<string, unknown>[]
}) {
    const queues = new Map<unknown, unknown[][]>()
    for (const entry of config.selects ?? []) {
        const queue = queues.get(entry.table) ?? []
        queue.push([...entry.rows])
        queues.set(entry.table, queue)
    }
    const inserted: {
        table: unknown
        values: Record<string, unknown>
        set?: Record<string, unknown>
    }[] = []
    const updated: { table: unknown; values: Record<string, unknown> }[] = []
    const insertRows = [...(config.insertRows ?? [])]
    const db = {
        select: () => {
            let selected: unknown = null
            const query = {
                from(table: unknown) {
                    selected = table
                    return query
                },
                where() {
                    return query
                },
                orderBy() {
                    return query
                },
                limit() {
                    return query
                },
                then(
                    resolve: (value: unknown[]) => void,
                    reject?: (reason: unknown) => void
                ) {
                    try {
                        const queue = queues.get(selected) ?? []
                        resolve(queue.shift() ?? [])
                    } catch (error) {
                        reject?.(error)
                    }
                },
            }
            return query
        },
        insert: (table: unknown) => ({
            values: (values: Record<string, unknown>) => {
                inserted.push({ table, values })
                const row = insertRows.shift() ?? {
                    id: 'row-1',
                    ...values,
                    createdAt: NOW,
                    updatedAt: NOW,
                }
                const chain = {
                    onConflictDoUpdate: (input: {
                        set: Record<string, unknown>
                    }) => {
                        inserted[inserted.length - 1] = {
                            table,
                            values,
                            set: input.set,
                        }
                        return {
                            returning: () =>
                                Promise.resolve([{ ...row, ...input.set }]),
                            then: (resolve: (value: unknown) => void) => {
                                resolve([{ ...row, ...input.set }])
                            },
                        }
                    },
                    returning: () => Promise.resolve([row]),
                    then: (resolve: (value: unknown) => void) => {
                        resolve([row])
                    },
                }
                return chain
            },
        }),
        update: (table: unknown) => ({
            set: (values: Record<string, unknown>) => {
                updated.push({ table, values })
                const chain = {
                    where: () => chain,
                    then: (resolve: (value: unknown) => void) => {
                        resolve([{ id: 'updated-1' }])
                    },
                }
                return chain
            },
        }),
    }
    return {
        db,
        inserted,
        updated,
        database: {
            use: (run: (db: unknown) => Promise<unknown>) =>
                Effect.tryPromise({
                    try: () => run(db),
                    catch: (error) => error,
                }),
        },
    }
}

function policy(overrides: Partial<PreviewPolicy> = {}): PreviewPolicy {
    return { ...resolvePreviewPolicy({}), ...overrides }
}

async function runEvaluate(
    preview: PullRequestPreviewRow,
    mode: PreviewPolicy['protection'],
    fake: ReturnType<typeof fakeDb>
) {
    return Effect.runPromise(
        new PreviewProtectionService.live()
            .evaluate({ policy: policy({ protection: mode }), preview })
            .pipe(
                Effect.provideService(FleetDb, fake.database as never)
            ) as Effect.Effect<{
            decision: 'allow' | 'refuse'
            reason: string | null
        }>
    )
}

describe('preview protection adapter helpers', () => {
    it('hashes and verifies tokens without storing plaintext', () => {
        const token = 'preview-secret-token'
        const hash = hashPreviewProtectionToken(token)
        expect(hash).toHaveLength(64)
        expect(hash).not.toContain(token)
        expect(verifyPreviewProtectionToken(token, hash)).toBe(true)
        expect(verifyPreviewProtectionToken('other', hash)).toBe(false)
        const generated = generatePreviewProtectionTokenHash()
        expect(generated).toHaveLength(64)
    })

    it('validates middleware definitions by mode with typed refusals', () => {
        expect(
            validatePreviewProtectionMiddleware(
                middlewareDef() as never,
                'sign-in'
            ).ok
        ).toBe(true)
        const basic = middlewareDef({
            kind: 'basicAuth',
            config: { users: ['preview:hash'] },
        })
        expect(
            validatePreviewProtectionMiddleware(basic as never, 'sign-in')
        ).toMatchObject({ ok: false, code: 'middleware_wrong_provider' })
        expect(
            validatePreviewProtectionMiddleware(basic as never, 'token').ok
        ).toBe(true)
        expect(
            validatePreviewProtectionMiddleware(
                middlewareDef({ enabled: false }) as never,
                'sign-in'
            )
        ).toMatchObject({ ok: false, code: 'middleware_disabled' })
        expect(
            validatePreviewProtectionMiddleware(
                middlewareDef({
                    config: { address: 'http://localhost/x' },
                }) as never,
                'sign-in'
            )
        ).toMatchObject({ ok: false, code: 'middleware_invalid' })
    })

    it('merges route middleware without clobbering existing entries', () => {
        expect(attachMiddlewareToRouteValue(null, 'preview-auth')).toEqual([
            'preview-auth',
        ])
        expect(
            attachMiddlewareToRouteValue(
                ['strip-1', 'preview-auth'],
                'preview-auth'
            )
        ).toEqual(['strip-1', 'preview-auth'])
        expect(attachMiddlewareToRouteValue('strip-1', 'preview-auth')).toEqual(
            ['strip-1', 'preview-auth']
        )
    })
})

describe('enforcePreviewProtection (binding matrix)', () => {
    it('allows none mode via the service and persists active/open state', async () => {
        const fake = fakeDb({})
        const result = await runEvaluate(makePreview(), 'none', fake)
        expect(result).toEqual({ decision: 'allow', reason: null })
        expect(fake.inserted[0]).toMatchObject({
            table: previewAccessStates,
            values: expect.objectContaining({
                previewId: PREVIEW_ID,
                mode: 'none',
                status: 'active',
                enforced: true,
                reason: null,
            }),
        })
    })

    it('enforces sign-in with a persisted auth-provider ref and Traefik route middleware', async () => {
        const fake = fakeDb({
            selects: [
                { table: previewProtectionBindings, rows: [binding()] },
                { table: middlewareDefinitions, rows: [middlewareDef()] },
                {
                    table: services,
                    rows: [
                        {
                            id: SERVICE_ID,
                            projectId: PROJECT_ID,
                            groupId: null,
                        },
                    ],
                },
                { table: traefikServiceConfigs, rows: [{ id: 'config-1' }] },
                { table: traefikDomainRoutes, rows: [routeRow()] },
            ],
        })
        const result = await runEvaluate(makePreview(), 'sign-in', fake)
        expect(result).toEqual({ decision: 'allow', reason: null })
        expect(fake.updated).toContainEqual({
            table: traefikDomainRoutes,
            values: expect.objectContaining({
                middleware: ['preview-auth'],
            }),
        })
        expect(fake.inserted[0]).toMatchObject({
            table: previewAccessStates,
            values: expect.objectContaining({
                mode: 'sign-in',
                status: 'active',
                enforced: true,
                reason: null,
                authProviderRef: 'sso',
                middlewareRef: 'preview-auth',
                routerRef: 'route-1',
                tokenHash: null,
            }),
        })
    })

    it('enforces token mode with only a stored hash and no plaintext in the view', async () => {
        const token = 'one-time-preview-token'
        const hash = hashPreviewProtectionToken(token)
        const basic = middlewareDef({
            kind: 'basicAuth',
            config: { users: ['preview:stored-hash'] },
        })
        const fake = fakeDb({
            selects: [
                {
                    table: previewProtectionBindings,
                    rows: [
                        binding({
                            mode: 'token',
                            authProviderRef: 'preview-token',
                            tokenHash: hash,
                            middlewareName: 'preview-auth',
                        }),
                    ],
                },
                { table: middlewareDefinitions, rows: [basic] },
                {
                    table: services,
                    rows: [
                        {
                            id: SERVICE_ID,
                            projectId: PROJECT_ID,
                            groupId: null,
                        },
                    ],
                },
                { table: traefikServiceConfigs, rows: [{ id: 'config-1' }] },
                { table: traefikDomainRoutes, rows: [routeRow()] },
            ],
        })
        const result = await runEvaluate(makePreview(), 'token', fake)
        expect(result).toEqual({ decision: 'allow', reason: null })
        const insert = fake.inserted[0]!.values
        expect(insert).toMatchObject({
            mode: 'token',
            status: 'active',
            enforced: true,
            tokenHash: hash,
            routerRef: 'route-1',
        })
        expect(JSON.stringify(insert)).not.toContain(token)
    })

    it('refuses a missing binding (status refused, enforced false, names deps)', async () => {
        const fake = fakeDb({
            selects: [{ table: previewProtectionBindings, rows: [] }],
        })
        const result = await runEvaluate(makePreview(), 'sign-in', fake)
        expect(result.decision).toBe('refuse')
        expect(result.reason).toContain('auth-provider')
        expect(result.reason).toContain('Traefik')
        expect(result.reason).toContain('binding_missing')
        expect(fake.inserted[0]).toMatchObject({
            table: previewAccessStates,
            values: expect.objectContaining({
                mode: 'sign-in',
                status: 'refused',
                enforced: false,
                routerRef: null,
                tokenHash: null,
            }),
        })
    })

    it('refuses disabled, wrong-provider, missing middleware and cross-tenant bindings', async () => {
        const cases = [
            {
                fake: fakeDb({
                    selects: [
                        {
                            table: previewProtectionBindings,
                            rows: [binding({ enabled: false })],
                        },
                    ],
                }),
                code: 'binding_disabled',
            },
            {
                fake: fakeDb({
                    selects: [
                        {
                            table: previewProtectionBindings,
                            rows: [binding({ projectId: 'other-project' })],
                        },
                    ],
                }),
                code: 'binding_cross_tenant',
            },
            {
                fake: fakeDb({
                    selects: [
                        {
                            table: previewProtectionBindings,
                            rows: [binding({ middlewareDefinitionId: null })],
                        },
                    ],
                }),
                code: 'middleware_missing',
            },
            {
                fake: fakeDb({
                    selects: [
                        { table: previewProtectionBindings, rows: [binding()] },
                        {
                            table: middlewareDefinitions,
                            rows: [
                                middlewareDef({
                                    kind: 'basicAuth',
                                    config: { users: ['preview:hash'] },
                                }),
                            ],
                        },
                    ],
                }),
                code: 'middleware_wrong_provider',
            },
            {
                fake: fakeDb({
                    selects: [
                        { table: previewProtectionBindings, rows: [binding()] },
                        {
                            table: middlewareDefinitions,
                            rows: [middlewareDef({ enabled: false })],
                        },
                    ],
                }),
                code: 'middleware_disabled',
            },
            {
                fake: fakeDb({
                    selects: [
                        {
                            table: previewProtectionBindings,
                            rows: [
                                binding({
                                    mode: 'token',
                                    tokenHash: null,
                                    authProviderRef: 'preview-token',
                                }),
                            ],
                        },
                    ],
                }),
                code: 'token_hash_missing',
            },
            {
                fake: fakeDb({
                    selects: [
                        {
                            table: previewProtectionBindings,
                            rows: [
                                binding({
                                    mode: 'token',
                                    tokenHash: hashPreviewProtectionToken('t'),
                                    tokenStatus: 'revoked',
                                    authProviderRef: 'preview-token',
                                }),
                            ],
                        },
                    ],
                }),
                code: 'token_revoked',
            },
        ]
        for (const entry of cases) {
            const result = await enforcePreviewProtection(
                entry.fake.db as never,
                {
                    mode: entry.code.startsWith('token') ? 'token' : 'sign-in',
                    preview: makePreview(),
                }
            )
            expect(result.decision).toBe('refuse')
            if (result.decision === 'refuse') {
                expect(result.reason).toContain(entry.code)
                expect(result.reason).toContain('auth-provider')
                expect(result.reason).toContain('Traefik')
            }
        }
    })

    it('refuses when the preview route is missing, and stays pending before provisioning', async () => {
        const noRoute = fakeDb({
            selects: [
                { table: previewProtectionBindings, rows: [binding()] },
                { table: middlewareDefinitions, rows: [middlewareDef()] },
                {
                    table: services,
                    rows: [
                        {
                            id: SERVICE_ID,
                            projectId: PROJECT_ID,
                            groupId: null,
                        },
                    ],
                },
                { table: traefikServiceConfigs, rows: [{ id: 'config-1' }] },
                { table: traefikDomainRoutes, rows: [] },
            ],
        })
        const refused = await enforcePreviewProtection(noRoute.db as never, {
            mode: 'sign-in',
            preview: makePreview(),
        })
        expect(refused).toMatchObject({
            decision: 'refuse',
            status: 'refused',
            enforced: false,
        })
        if (refused.decision === 'refuse') {
            expect(refused.reason).toContain('traefik_preview_route_missing')
        }

        const pending = fakeDb({
            selects: [
                { table: previewProtectionBindings, rows: [binding()] },
                { table: middlewareDefinitions, rows: [middlewareDef()] },
                {
                    table: services,
                    rows: [
                        {
                            id: SERVICE_ID,
                            projectId: PROJECT_ID,
                            groupId: null,
                        },
                    ],
                },
            ],
        })
        const result = await enforcePreviewProtection(pending.db as never, {
            mode: 'sign-in',
            preview: makePreview({ previewDomain: null, previewUrl: null }),
        })
        expect(result).toMatchObject({
            decision: 'allow',
            status: 'pending',
            enforced: false,
            middlewareRef: 'preview-auth',
        })
        expect(pending.updated).toEqual([])
    })
})

describe('bindPreviewProtectionRoute (provisioning hook)', () => {
    it('attaches the middleware to the created route and activates persisted access state', async () => {
        const fake = fakeDb({
            selects: [
                {
                    table: services,
                    rows: [
                        {
                            id: SERVICE_ID,
                            projectId: PROJECT_ID,
                            groupId: null,
                        },
                    ],
                },
                { table: previewProtectionBindings, rows: [binding()] },
                { table: middlewareDefinitions, rows: [middlewareDef()] },
                { table: traefikServiceConfigs, rows: [{ id: 'config-1' }] },
                { table: traefikDomainRoutes, rows: [routeRow()] },
                {
                    table: pullRequestPreviews,
                    rows: [{ id: PREVIEW_ID }],
                },
            ],
        })
        const result = await bindPreviewProtectionRoute(fake.db as never, {
            serviceId: SERVICE_ID,
            host: 'pr-7.example.com',
            mode: 'sign-in',
            previewName: 'pr-7-22222222',
        })
        expect(result).toEqual({
            bound: true,
            middlewareRef: 'preview-auth',
            routerRef: 'route-1',
        })
        expect(fake.updated).toContainEqual({
            table: traefikDomainRoutes,
            values: expect.objectContaining({
                middleware: ['preview-auth'],
            }),
        })
        expect(fake.updated).toContainEqual({
            table: previewAccessStates,
            values: expect.objectContaining({
                mode: 'sign-in',
                status: 'active',
                enforced: true,
                reason: null,
                authProviderRef: 'sso',
                middlewareRef: 'preview-auth',
                routerRef: 'route-1',
            }),
        })
    })

    it('leaves none open and refuses when the binding is absent', async () => {
        const none = await bindPreviewProtectionRoute(fakeDb({}).db as never, {
            serviceId: SERVICE_ID,
            host: 'pr-7.example.com',
            mode: 'none',
        })
        expect(none).toEqual({
            bound: true,
            middlewareRef: null,
            routerRef: null,
        })

        const missing = await bindPreviewProtectionRoute(
            fakeDb({
                selects: [
                    {
                        table: services,
                        rows: [
                            {
                                id: SERVICE_ID,
                                projectId: PROJECT_ID,
                                groupId: null,
                            },
                        ],
                    },
                    { table: previewProtectionBindings, rows: [] },
                ],
            }).db as never,
            {
                serviceId: SERVICE_ID,
                host: 'pr-7.example.com',
                mode: 'token',
            }
        )
        expect(missing.bound).toBe(false)
        if (!missing.bound) {
            expect(missing.reason).toContain('binding_missing')
            expect(missing.reason).toContain('Traefik')
        }
    })
})

describe('PreviewProtectionService views', () => {
    it('exposes binding metadata on the access view without any token', () => {
        const row: PreviewAccessStateRow = {
            id: 'state-1',
            previewId: PREVIEW_ID,
            mode: 'token',
            status: 'active',
            enforced: true,
            reason: null,
            tokenHash: hashPreviewProtectionToken('hidden'),
            authProviderRef: 'preview-token',
            middlewareRef: 'preview-auth',
            routerRef: 'route-1',
            createdAt: NOW,
            updatedAt: NOW,
        }
        const view = toPreviewAccessStateView(row)
        expect(view).toMatchObject({
            authProviderRef: 'preview-token',
            middlewareRef: 'preview-auth',
            routerRef: 'route-1',
            status: 'active',
            enforced: true,
        })
        expect(JSON.stringify(view)).not.toContain('hidden')
        expect(JSON.stringify(view)).not.toContain(row.tokenHash ?? 'missing')
        expect('tokenHash' in view).toBe(false)
    })

    it('reads persisted state through getState', async () => {
        const row: PreviewAccessStateRow = {
            id: 'state-1',
            previewId: PREVIEW_ID,
            mode: 'sign-in',
            status: 'active',
            enforced: true,
            reason: null,
            tokenHash: null,
            authProviderRef: 'sso',
            middlewareRef: 'preview-auth',
            routerRef: 'route-1',
            createdAt: NOW,
            updatedAt: NOW,
        }
        const fake = fakeDb({
            selects: [{ table: previewAccessStates, rows: [row] }],
        })
        const view = await Effect.runPromise(
            new PreviewProtectionService.live()
                .getState(PREVIEW_ID)
                .pipe(
                    Effect.provideService(FleetDb, fake.database as never)
                ) as Effect.Effect<ReturnType<
                typeof toPreviewAccessStateView
            > | null>
        )
        expect(view).toEqual(toPreviewAccessStateView(row))
    })
})
