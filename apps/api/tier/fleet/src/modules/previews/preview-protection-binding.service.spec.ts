import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    previewProtectionBindings,
    type PreviewProtectionBindingRow,
} from '@deployer/schema/global/platform/preview-environment'
import { services } from '@deployer/schema/global/project/deployment'
import { groups } from '@deployer/schema/global/project/group'
import { middlewareDefinitions } from '@deployer/schema/global/traefik/ingress'

import { FleetDb } from '@/core/database/fleet-db'
import { FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import {
    PreviewBindingService,
    toPreviewProtectionBindingView,
} from './preview-binding.service'
import {
    hashPreviewProtectionToken,
    previewProtectionRefusalReason,
} from './preview-protection.adapter'

const NOW = new Date('2026-06-01T00:00:00Z')
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'

function middlewareDef(overrides: Record<string, unknown> = {}) {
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
    const inserts: Record<string, unknown>[] = []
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
                then(resolve: (value: unknown[]) => void) {
                    const queue = queues.get(selected) ?? []
                    resolve(queue.shift() ?? [])
                },
            }
            return query
        },
        insert: () => ({
            values: (values: Record<string, unknown>) => {
                inserts.push(values)
                const row = insertRows.shift() ?? {
                    id: 'binding-1',
                    ...values,
                    createdAt: NOW,
                    updatedAt: NOW,
                }
                return {
                    onConflictDoUpdate: () => ({
                        returning: () => Promise.resolve([row]),
                    }),
                    returning: () => Promise.resolve([row]),
                }
            },
        }),
    }
    return {
        database: {
            use: (run: (db: unknown) => Promise<unknown>) =>
                Effect.tryPromise({
                    try: () => run(db),
                    catch: (error) => error,
                }),
        },
        inserts,
    }
}

function run<A>(
    effect: Effect.Effect<A, unknown, any>,
    fake: ReturnType<typeof fakeDb>
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(FleetDb, fake.database as never)
        ) as Effect.Effect<A>
    )
}

function serviceRow(overrides: Record<string, unknown> = {}) {
    return {
        id: SERVICE_ID,
        projectId: PROJECT_ID,
        groupId: null,
        ...overrides,
    }
}

describe('PreviewBindingService protection bindings', () => {
    it('refuses sign-in without authProviderRef and token without a middleware', async () => {
        const fake = fakeDb({})
        const service = new PreviewBindingService.live()
        const missingProvider = await run(
            Effect.flip(
                service.upsertProtectionBinding(
                    {
                        serviceId: SERVICE_ID,
                        mode: 'sign-in',
                        middlewareDefinitionId: 'mw-1',
                    },
                    'actor-1'
                )
            ),
            fake
        )
        expect(missingProvider).toBeInstanceOf(FleetInvalid)
        expect((missingProvider as FleetInvalid).publicMessage()).toContain(
            'authProviderRef'
        )

        const missingMiddleware = await run(
            Effect.flip(
                service.upsertProtectionBinding(
                    {
                        serviceId: SERVICE_ID,
                        mode: 'token',
                        middlewareDefinitionId: '',
                    },
                    'actor-1'
                )
            ),
            fake
        )
        expect(missingMiddleware).toBeInstanceOf(FleetInvalid)
        expect((missingMiddleware as FleetInvalid).publicMessage()).toContain(
            'middlewareDefinitionId'
        )
    })

    it('validates auth middleware kind and service scope, and refuses wrong provider', async () => {
        const wrongKind = fakeDb({
            selects: [
                { table: services, rows: [serviceRow()] },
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
        })
        const service = new PreviewBindingService.live()
        const wrongProvider = await run(
            Effect.flip(
                service.upsertProtectionBinding(
                    {
                        serviceId: SERVICE_ID,
                        mode: 'sign-in',
                        authProviderRef: 'sso',
                        middlewareDefinitionId: 'mw-1',
                    },
                    'actor-1'
                )
            ),
            wrongKind
        )
        expect(wrongProvider).toBeInstanceOf(FleetInvalid)
        expect((wrongProvider as FleetInvalid).publicMessage()).toContain(
            'forwardAuth'
        )

        const crossTenant = fakeDb({
            selects: [
                {
                    table: services,
                    rows: [serviceRow({ groupId: 'group-a' })],
                },
                {
                    table: middlewareDefinitions,
                    rows: [
                        middlewareDef({
                            scopeKind: 'group',
                            groupId: 'group-b',
                        }),
                    ],
                },
                {
                    table: groups,
                    rows: [
                        {
                            id: 'group-a',
                            parentId: null,
                            projectId: PROJECT_ID,
                        },
                    ],
                },
            ],
        })
        const scopeRefused = await run(
            Effect.flip(
                service.upsertProtectionBinding(
                    {
                        serviceId: SERVICE_ID,
                        mode: 'sign-in',
                        authProviderRef: 'sso',
                        middlewareDefinitionId: 'mw-1',
                    },
                    'actor-1'
                )
            ),
            crossTenant
        )
        expect(scopeRefused).toBeInstanceOf(FleetInvalid)
        expect((scopeRefused as FleetInvalid).publicMessage()).toContain(
            'scoped outside'
        )
    })

    it('persists sign-in binding referencing auth-provider ref and middleware metadata', async () => {
        const fake = fakeDb({
            selects: [
                { table: services, rows: [serviceRow()] },
                { table: middlewareDefinitions, rows: [middlewareDef()] },
                { table: previewProtectionBindings, rows: [] },
            ],
        })
        const service = new PreviewBindingService.live()
        const view = await run(
            service.upsertProtectionBinding(
                {
                    serviceId: SERVICE_ID,
                    mode: 'sign-in',
                    authProviderRef: 'sso',
                    middlewareDefinitionId: 'mw-1',
                },
                'actor-1'
            ),
            fake
        )
        expect(view).toMatchObject({
            serviceId: SERVICE_ID,
            projectId: PROJECT_ID,
            mode: 'sign-in',
            authProviderRef: 'sso',
            middlewareDefinitionId: 'mw-1',
            middlewareName: 'preview-auth',
            routerName: 'preview-sign-in-22222222',
            tokenConfigured: false,
            enabled: true,
            createdBy: 'actor-1',
        })
        expect(view).not.toHaveProperty('tokenHash')
        expect(fake.inserts[0]).toMatchObject({
            serviceId: SERVICE_ID,
            projectId: PROJECT_ID,
            mode: 'sign-in',
            authProviderRef: 'sso',
            middlewareName: 'preview-auth',
            tokenHash: null,
        })
    })

    it('stores only the token hash for token bindings and never returns plaintext', async () => {
        const token = 'operator-visible-once-token'
        const fake = fakeDb({
            selects: [
                { table: services, rows: [serviceRow()] },
                {
                    table: middlewareDefinitions,
                    rows: [
                        middlewareDef({
                            kind: 'basicAuth',
                            config: { users: ['preview:hash'] },
                        }),
                    ],
                },
                { table: previewProtectionBindings, rows: [] },
            ],
        })
        const service = new PreviewBindingService.live()
        const view = await run(
            service.upsertProtectionBinding(
                {
                    serviceId: SERVICE_ID,
                    mode: 'token',
                    authProviderRef: 'preview-token',
                    middlewareDefinitionId: 'mw-1',
                    token,
                },
                'actor-1'
            ),
            fake
        )
        const stored = fake.inserts[0]!
        expect(stored.tokenHash).toBe(hashPreviewProtectionToken(token))
        expect(JSON.stringify(stored)).not.toContain(token)
        expect(JSON.stringify(view)).not.toContain(token)
        expect(JSON.stringify(view)).not.toContain(String(stored.tokenHash))
        expect(view.tokenConfigured).toBe(true)
        expect(view.tokenStatus).toBe('active')
    })

    it('generates a hash-only token when no token is supplied', async () => {
        const fake = fakeDb({
            selects: [
                { table: services, rows: [serviceRow()] },
                {
                    table: middlewareDefinitions,
                    rows: [
                        middlewareDef({
                            kind: 'basicAuth',
                            config: { users: ['preview:hash'] },
                        }),
                    ],
                },
                { table: previewProtectionBindings, rows: [] },
            ],
        })
        const service = new PreviewBindingService.live()
        const view = await run(
            service.upsertProtectionBinding(
                {
                    serviceId: SERVICE_ID,
                    mode: 'token',
                    middlewareDefinitionId: 'mw-1',
                },
                'actor-1'
            ),
            fake
        )
        const stored = fake.inserts[0]!
        expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/)
        expect(view.tokenConfigured).toBe(true)
    })

    it('refuses an unknown service or middleware definition with typed errors', async () => {
        const service = new PreviewBindingService.live()
        const missingService = await run(
            Effect.flip(
                service.upsertProtectionBinding(
                    {
                        serviceId: SERVICE_ID,
                        mode: 'sign-in',
                        authProviderRef: 'sso',
                        middlewareDefinitionId: 'mw-1',
                    },
                    'actor-1'
                )
            ),
            fakeDb({ selects: [{ table: services, rows: [] }] })
        )
        expect(missingService).toBeInstanceOf(FleetNotFound)

        const missingMiddleware = await run(
            Effect.flip(
                service.upsertProtectionBinding(
                    {
                        serviceId: SERVICE_ID,
                        mode: 'sign-in',
                        authProviderRef: 'sso',
                        middlewareDefinitionId: 'mw-missing',
                    },
                    'actor-1'
                )
            ),
            fakeDb({
                selects: [
                    { table: services, rows: [serviceRow()] },
                    { table: middlewareDefinitions, rows: [] },
                ],
            })
        )
        expect(missingMiddleware).toBeInstanceOf(FleetNotFound)
    })

    it('views expose metadata only and refusal reasons name both dependencies', () => {
        const row: PreviewProtectionBindingRow = {
            id: 'binding-1',
            serviceId: SERVICE_ID,
            projectId: PROJECT_ID,
            mode: 'token',
            authProviderRef: 'preview-token',
            middlewareDefinitionId: 'mw-1',
            middlewareName: 'preview-auth',
            routerName: 'preview-token-22222222',
            tokenHash: hashPreviewProtectionToken('secret-token'),
            tokenStatus: 'active',
            enabled: true,
            createdBy: 'actor-1',
            updatedBy: null,
            createdAt: NOW,
            updatedAt: NOW,
        }
        const view = toPreviewProtectionBindingView(row)
        expect(view.tokenConfigured).toBe(true)
        expect('tokenHash' in view).toBe(false)
        expect(JSON.stringify(view)).not.toContain('secret-token')
        expect(String(previewProtectionRefusalReason('sign-in'))).toContain(
            'auth-provider'
        )
        expect(String(previewProtectionRefusalReason('token'))).toContain(
            'Traefik'
        )
    })
})
