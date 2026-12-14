import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    IngressConfigSnapshotRow,
    MiddlewareChainEntryRow,
    MiddlewareChainRow,
    MiddlewareDefinitionRow,
    MiddlewareValueRow,
} from '@deployer/schema/global/traefik/ingress'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { FleetDb } from '@/core/database/fleet-db'
import { FleetConflict, FleetInvalid } from '@/core/fleet.errors'

import {
    IngressStore,
    type BoundaryGroupPolicy,
    type IngressStoreShape,
    type RouteRow,
} from '../repositories/ingress.repository'

import {
    INGRESS_SECRET_MASK,
    IngressService,
    maskMiddlewareConfig,
    unmaskMiddlewareConfig,
} from './ingress.service'

/**
 * The secret-boundary contract: a read masks, a write resolves the mask, and neither the mask nor
 * a dangling chain id can reach storage or the next publish.
 */

const NOW = new Date('2026-12-10T09:00:00.000Z')
const DEFINITION_ID = '11111111-1111-4111-8111-111111111111'
const VALUE_ID = '22222222-2222-4222-8222-222222222222'
const CHAIN_ID = '33333333-3333-4333-8333-333333333333'
const ENTRY_ID = '44444444-4444-4444-8444-444444444444'
const SNAPSHOT_ID = '55555555-5555-4555-8555-555555555555'
const SERVICE_ID = '66666666-6666-4666-8666-666666666666'

const definition = (
    overrides: Partial<MiddlewareDefinitionRow> = {}
): MiddlewareDefinitionRow => ({
    id: DEFINITION_ID,
    name: 'shop-auth',
    kind: 'basicAuth',
    kindVersion: 1,
    scopeKind: 'global',
    groupId: null,
    serviceId: null,
    owner: 'operator',
    description: null,
    config: { users: ['alice:hash'] },
    enabled: true,
    rowVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const value = (
    overrides: Partial<MiddlewareValueRow> = {}
): MiddlewareValueRow => ({
    id: VALUE_ID,
    definitionId: DEFINITION_ID,
    scopeKind: 'global',
    groupId: null,
    serviceId: null,
    envKind: null,
    config: { users: ['bob:valuehash'] },
    enforced: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const chain = (
    overrides: Partial<MiddlewareChainRow> = {}
): MiddlewareChainRow => ({
    id: CHAIN_ID,
    name: 'shop-chain',
    scopeKind: 'global',
    groupId: null,
    serviceId: null,
    owner: 'operator',
    description: null,
    enabled: true,
    rowVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const entry = (
    overrides: Partial<MiddlewareChainEntryRow> = {}
): MiddlewareChainEntryRow => ({
    id: ENTRY_ID,
    chainId: CHAIN_ID,
    definitionId: DEFINITION_ID,
    position: 0,
    overrides: { users: ['alice:overridehash'] },
    enabled: true,
    createdAt: NOW,
    ...overrides,
})

const route = (
    overrides: Partial<RouteRow> = {}
): { route: RouteRow; serviceName: string } => ({
    route: {
        id: SERVICE_ID,
        name: 'shop',
        owner: 'operator',
        source: 'platform',
        sourceRef: null,
        serviceId: SERVICE_ID,
        port: 3000,
        externalUrl: null,
        protocol: 'http',
        matcher: { hosts: ['shop.example.com'] },
        priority: null,
        chains: [CHAIN_ID],
        tls: 'inherit',
        redirects: [],
        split: null,
        visibility: 'public',
        enabled: true,
        rowVersion: 1,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    },
    serviceName: 'shop-svc',
})

const snapshotRow = (
    content: Record<string, unknown>
): IngressConfigSnapshotRow => ({
    id: SNAPSHOT_ID,
    envKind: 'production',
    hash: 'snapshot-hash',
    content,
    reason: 'test publish',
    actor: null,
    source: 'publish',
    restoredFrom: null,
    active: true,
    createdAt: NOW,
})

type EntryWrite = {
    definitionId: string
    overrides: Record<string, unknown>
    enabled: boolean
}

/** The rows a fake `createChain`/`updateChain` returns from what the service passed it. */
const storedChainEntries = (
    entries: readonly EntryWrite[]
): MiddlewareChainEntryRow[] =>
    entries.map((item, position) => ({
        id: ENTRY_ID,
        chainId: CHAIN_ID,
        definitionId: item.definitionId,
        position,
        overrides: item.overrides,
        enabled: item.enabled,
        createdAt: NOW,
    }))

/** Every method a test does not override dies loudly instead of returning a plausible fake. */
function fakeStore(
    overrides: Partial<IngressStoreShape> = {}
): IngressStoreShape {
    const base: Partial<IngressStoreShape> = {
        listDefinitions: () => Effect.succeed([]),
        findDefinition: () => Effect.succeed(null),
        findDefinitionByName: () => Effect.succeed(null),
        createDefinition: () => Effect.die(new Error('not used')),
        updateDefinition: () => Effect.die(new Error('not used')),
        countChainUses: () => Effect.succeed(0),
        deleteDefinition: () => Effect.succeed(0),
        listValues: () => Effect.succeed([]),
        listValuesFor: () => Effect.succeed([]),
        findValue: () => Effect.succeed(null),
        insertValue: () => Effect.die(new Error('not used')),
        updateValue: () => Effect.die(new Error('not used')),
        deleteValue: () => Effect.succeed(0),
        listChains: () => Effect.succeed([]),
        findChain: () => Effect.succeed(null),
        findChainByName: () => Effect.succeed(null),
        createChain: () => Effect.die(new Error('not used')),
        updateChain: () => Effect.die(new Error('not used')),
        deleteChain: () => Effect.succeed(0),
        countRouteUses: () => Effect.succeed(0),
        listRoutes: () => Effect.succeed([]),
        findRoute: () => Effect.succeed(null),
        serviceName: () => Effect.succeed(null),
        findRouteByName: () => Effect.succeed(null),
        serviceNames: () => Effect.succeed(new Map<string, string>()),
        createRoute: () => Effect.die(new Error('not used')),
        updateRoute: () => Effect.die(new Error('not used')),
        deleteRoute: () => Effect.succeed(0),
        listSnapshots: () => Effect.succeed([]),
        findSnapshot: () => Effect.succeed(null),
        findActiveSnapshot: () => Effect.succeed(null),
        findSnapshotByHash: () => Effect.succeed(null),
        listActiveLanePublications: () => Effect.succeed([]),
        groupPoliciesForServices: () =>
            Effect.succeed(new Map<string, BoundaryGroupPolicy>()),
        recordTrafficPolicyReports: () => Effect.void,
        publishLanePublications: () => Effect.die(new Error('not used')),
        publishSnapshot: () => Effect.die(new Error('not used')),
        activateSnapshot: () => Effect.die(new Error('not used')),
    }
    return { ...base, ...overrides } as unknown as IngressStoreShape
}

function serviceFor(store: IngressStoreShape) {
    return provideTo(new IngressService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(IngressStore, store),
            Effect.provideService(FleetDb, {} as never),
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
    )
}

async function failureOf<A>(
    effect: Effect.Effect<A, unknown>
): Promise<unknown> {
    try {
        await Effect.runPromise(effect)
        return null
    } catch (error) {
        return error
    }
}

describe('middleware secret masking', () => {
    it('masks a secret definition on list and get', async () => {
        const ingress = serviceFor(
            fakeStore({
                listDefinitions: () => Effect.succeed([definition()]),
                findDefinition: () => Effect.succeed(definition()),
            })
        )

        const listed = await Effect.runPromise(ingress.listDefinitions())
        const fetched = await Effect.runPromise(
            ingress.getDefinition(DEFINITION_ID)
        )

        expect(listed[0]?.config).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
        expect(fetched.config).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
    })

    it('leaves a non-secret definition config untouched', async () => {
        const ingress = serviceFor(
            fakeStore({
                listDefinitions: () =>
                    Effect.succeed([
                        definition({
                            kind: 'headers',
                            config: {
                                customRequestHeaders: { 'X-Tenant': 'acme' },
                            },
                        }),
                    ]),
            })
        )

        const listed = await Effect.runPromise(ingress.listDefinitions())

        expect(listed[0]?.config).toEqual({
            customRequestHeaders: { 'X-Tenant': 'acme' },
        })
    })

    it('masks both config and rendered on preview without feeding the mask to the renderer', async () => {
        const ingress = serviceFor(
            fakeStore({
                listDefinitions: () => Effect.succeed([definition()]),
                listValuesFor: () => Effect.succeed([]),
            })
        )

        const preview = await Effect.runPromise(
            ingress.preview({ envKind: 'production' })
        )

        expect(preview.issues).toEqual([])
        expect(preview.items[0]?.config).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
        expect(preview.items[0]?.rendered).toEqual({
            basicAuth: { users: [`alice:${INGRESS_SECRET_MASK}`] },
        })
    })

    it('keeps the stored hash when an update echoes the mask, and stores a supplied hash', async () => {
        const writes: Record<string, unknown>[] = []
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                updateDefinition: (_id, _rowVersion, values) => {
                    writes.push(values)
                    return Effect.succeed({
                        ...definition(),
                        ...values,
                        rowVersion: 2,
                    })
                },
            })
        )

        const kept = await Effect.runPromise(
            ingress.updateDefinition(DEFINITION_ID, {
                config: { users: [`alice:${INGRESS_SECRET_MASK}`] },
                rowVersion: 1,
            })
        )
        const replaced = await Effect.runPromise(
            ingress.updateDefinition(DEFINITION_ID, {
                config: { users: ['alice:newhash'] },
                rowVersion: 1,
            })
        )

        expect(writes[0]?.config).toEqual({ users: ['alice:hash'] })
        expect(kept.config).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
        expect(writes[1]?.config).toEqual({ users: ['alice:newhash'] })
        expect(replaced.config).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
    })

    it('refuses to create a middleware with a masked secret', async () => {
        let created = 0
        const ingress = serviceFor(
            fakeStore({
                createDefinition: () => {
                    created += 1
                    return Effect.succeed(definition())
                },
            })
        )

        const error = await failureOf(
            ingress.createDefinition({
                name: 'new-auth',
                kind: 'basicAuth',
                config: { users: [`alice:${INGRESS_SECRET_MASK}`] },
                enabled: true,
                scopeKind: 'global',
            })
        )

        expect(error).toBeInstanceOf(FleetInvalid)
        expect((error as { reason?: string }).reason).toContain(
            'cannot inherit a stored credential'
        )
        expect(created).toBe(0)
    })

    it('accepts the literal mask string on a non-secret kind', async () => {
        const ingress = serviceFor(
            fakeStore({
                createDefinition: (values) =>
                    Effect.succeed(
                        definition({
                            kind: values.kind,
                            name: values.name,
                            config: values.config,
                            description: values.description,
                        })
                    ),
            })
        )

        const created = await Effect.runPromise(
            ingress.createDefinition({
                name: 'literal-header',
                kind: 'headers',
                config: {
                    customRequestHeaders: { 'X-Literal': INGRESS_SECRET_MASK },
                },
                enabled: true,
                scopeKind: 'global',
            })
        )

        expect(created.config).toEqual({
            customRequestHeaders: { 'X-Literal': INGRESS_SECRET_MASK },
        })
    })

    it('masks the values a definition lists', async () => {
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                listValues: () => Effect.succeed([value()]),
            })
        )

        const values = await Effect.runPromise(
            ingress.listValues(DEFINITION_ID)
        )

        expect(values[0]?.config).toEqual({
            users: [`bob:${INGRESS_SECRET_MASK}`],
        })
    })

    it('keeps the stored value hash when an upsert echoes the mask', async () => {
        const writes: Record<string, unknown>[] = []
        const stored = value({ config: { users: ['bob:oldhash'] } })
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                findValue: () => Effect.succeed(stored),
                listValues: () => Effect.succeed([stored]),
                updateValue: (_id, values) => {
                    writes.push(values)
                    return Effect.succeed(value({ ...values }))
                },
            })
        )

        const kept = await Effect.runPromise(
            ingress.upsertValue(DEFINITION_ID, {
                scopeKind: 'global',
                envKind: null,
                config: { users: [`bob:${INGRESS_SECRET_MASK}`] },
                enforced: false,
            })
        )

        expect(writes[0]?.config).toEqual({ users: ['bob:oldhash'] })
        expect(kept.config).toEqual({
            users: [`bob:${INGRESS_SECRET_MASK}`],
        })
    })

    it('stores a genuinely new hash alongside an echoed one', async () => {
        const writes: Record<string, unknown>[] = []
        const stored = value({ config: { users: ['bob:oldhash'] } })
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                findValue: () => Effect.succeed(stored),
                listValues: () => Effect.succeed([stored]),
                updateValue: (_id, values) => {
                    writes.push(values)
                    return Effect.succeed(value({ ...values }))
                },
            })
        )

        await Effect.runPromise(
            ingress.upsertValue(DEFINITION_ID, {
                scopeKind: 'global',
                envKind: null,
                config: {
                    users: [`bob:${INGRESS_SECRET_MASK}`, 'carol:newhash'],
                },
                enforced: false,
            })
        )

        expect(writes[0]?.config).toEqual({
            users: ['bob:oldhash', 'carol:newhash'],
        })
    })

    it('masks a secret definition overrides on chain list and get', async () => {
        const ingress = serviceFor(
            fakeStore({
                listDefinitions: () => Effect.succeed([definition()]),
                listChains: () =>
                    Effect.succeed([{ chain: chain(), entries: [entry()] }]),
                findChain: () =>
                    Effect.succeed({ chain: chain(), entries: [entry()] }),
            })
        )

        const listed = await Effect.runPromise(ingress.listChains())
        const fetched = await Effect.runPromise(ingress.getChain(CHAIN_ID))

        expect(listed[0]?.entries[0]?.overrides).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
        expect(fetched.entries[0]?.overrides).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
    })

    it('resolves a masked create-chain override against the definition base', async () => {
        const writes: EntryWrite[][] = []
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                createChain: (_values, entries) => {
                    writes.push([...entries])
                    return Effect.succeed({
                        chain: chain(),
                        entries: storedChainEntries(entries),
                    })
                },
            })
        )

        const created = await Effect.runPromise(
            ingress.createChain({
                name: 'shop-chain',
                scopeKind: 'global',
                enabled: true,
                entries: [
                    {
                        definitionId: DEFINITION_ID,
                        overrides: {
                            users: [`alice:${INGRESS_SECRET_MASK}`],
                        },
                        enabled: true,
                    },
                ],
            })
        )

        expect(writes[0]?.[0]?.overrides).toEqual({ users: ['alice:hash'] })
        expect(created.entries[0]?.overrides).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
    })

    it('resolves a masked update-chain override against the entry it replaces', async () => {
        const writes: EntryWrite[][] = []
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                findChain: () =>
                    Effect.succeed({
                        chain: chain(),
                        entries: [
                            entry({
                                overrides: { users: ['alice:oldoverride'] },
                            }),
                        ],
                    }),
                updateChain: (_id, _rowVersion, _values, entries) => {
                    const written = entries === undefined ? [] : [...entries]
                    writes.push(written)
                    return Effect.succeed({
                        chain: chain(),
                        entries: storedChainEntries(written),
                    })
                },
            })
        )

        const updated = await Effect.runPromise(
            ingress.updateChain(CHAIN_ID, {
                rowVersion: 1,
                entries: [
                    {
                        definitionId: DEFINITION_ID,
                        overrides: {
                            users: [`alice:${INGRESS_SECRET_MASK}`],
                        },
                        enabled: true,
                    },
                ],
            })
        )

        expect(writes[0]?.[0]?.overrides).toEqual({
            users: ['alice:oldoverride'],
        })
        expect(updated.entries[0]?.overrides).toEqual({
            users: [`alice:${INGRESS_SECRET_MASK}`],
        })
    })

    it('refuses a masked chain override with no stored counterpart', async () => {
        let created = 0
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () => Effect.succeed(definition()),
                createChain: () => {
                    created += 1
                    return Effect.die(new Error('not used'))
                },
            })
        )

        const error = await failureOf(
            ingress.createChain({
                name: 'shop-chain',
                scopeKind: 'global',
                enabled: true,
                entries: [
                    {
                        definitionId: DEFINITION_ID,
                        overrides: {
                            users: [`carol:${INGRESS_SECRET_MASK}`],
                        },
                        enabled: true,
                    },
                ],
            })
        )

        expect(error).toBeInstanceOf(FleetInvalid)
        expect((error as { reason?: string }).reason).toContain(
            'Enter the credential again'
        )
        expect(created).toBe(0)
    })

    it('accepts a literal mask string on a non-secret chain override', async () => {
        const writes: EntryWrite[][] = []
        const ingress = serviceFor(
            fakeStore({
                findDefinition: () =>
                    Effect.succeed(
                        definition({
                            kind: 'headers',
                            name: 'literal-header',
                            config: {
                                customRequestHeaders: { 'X-Tenant': 'acme' },
                            },
                        })
                    ),
                createChain: (_values, entries) => {
                    writes.push([...entries])
                    return Effect.succeed({
                        chain: chain(),
                        entries: storedChainEntries(entries),
                    })
                },
            })
        )

        const created = await Effect.runPromise(
            ingress.createChain({
                name: 'shop-chain',
                scopeKind: 'global',
                enabled: true,
                entries: [
                    {
                        definitionId: DEFINITION_ID,
                        overrides: {
                            customRequestHeaders: {
                                'X-Literal': INGRESS_SECRET_MASK,
                            },
                        },
                        enabled: true,
                    },
                ],
            })
        )

        expect(writes[0]?.[0]?.overrides).toEqual({
            customRequestHeaders: { 'X-Literal': INGRESS_SECRET_MASK },
        })
        expect(created.entries[0]?.overrides).toEqual({
            customRequestHeaders: { 'X-Literal': INGRESS_SECRET_MASK },
        })
    })

    it('masks the rendered object in a chain preview', async () => {
        const ingress = serviceFor(
            fakeStore({
                findChain: () =>
                    Effect.succeed({ chain: chain(), entries: [entry()] }),
                listDefinitions: () => Effect.succeed([definition()]),
                listValuesFor: () => Effect.succeed([]),
            })
        )

        const preview = await Effect.runPromise(
            ingress.previewChain(CHAIN_ID, { envKind: 'production' })
        )

        expect(preview.issues).toEqual([])
        expect(preview.items[0]?.rendered).toEqual({
            basicAuth: { users: [`alice:${INGRESS_SECRET_MASK}`] },
        })
    })

    it('masks secret users in compiled content after a publish, leaving storage intact', async () => {
        const snapshots: IngressConfigSnapshotRow[] = []
        const ingress = serviceFor(
            fakeStore({
                listRoutes: () =>
                    Effect.succeed([route({ chains: [CHAIN_ID] })]),
                listDefinitions: () => Effect.succeed([definition()]),
                listChains: () =>
                    Effect.succeed([
                        { chain: chain(), entries: [entry({ overrides: {} })] },
                    ]),
                listValuesFor: () => Effect.succeed([]),
                listActiveLanePublications: () => Effect.succeed([]),
                findActiveSnapshot: () => Effect.succeed(snapshots[0] ?? null),
                publishLanePublications: (input) => {
                    const row = snapshotRow(input.content)
                    snapshots.push(row)
                    return Effect.succeed(row)
                },
            })
        )

        const published = await Effect.runPromise(
            ingress.publish({ envKind: 'production', reason: 'test publish' })
        )
        const compiled = await Effect.runPromise(ingress.compiled('production'))

        expect(published.noop).toBe(false)
        const serialized = JSON.stringify(compiled.content)
        expect(serialized).not.toContain('alice:hash')
        expect(serialized).toContain(`alice:${INGRESS_SECRET_MASK}`)
        // The snapshot is the edge's document: it keeps the real hash.
        expect(JSON.stringify(snapshots[0]?.content)).toContain('alice:hash')
    })

    it('refuses to delete a chain a route still names, and deletes an unused one', async () => {
        let deleted = 0
        const refused = await failureOf(
            serviceFor(
                fakeStore({
                    countRouteUses: () => Effect.succeed(2),
                    deleteChain: () => {
                        deleted += 1
                        return Effect.succeed(1)
                    },
                })
            ).deleteChain(CHAIN_ID)
        )

        expect(refused).toBeInstanceOf(FleetConflict)
        expect((refused as { reason?: string }).reason).toContain('2 routes')
        expect((refused as { reason?: string }).reason).toContain(
            'next publish refuse'
        )
        expect(deleted).toBe(0)

        const removed = await Effect.runPromise(
            serviceFor(
                fakeStore({
                    countRouteUses: () => Effect.succeed(0),
                    deleteChain: () => Effect.succeed(1),
                })
            ).deleteChain(CHAIN_ID)
        )

        expect(removed).toEqual({ success: true })
    })
})

describe('secret config helpers', () => {
    it('masks every string and detects the sentinel', () => {
        expect(
            maskMiddlewareConfig({
                users: ['alice:hash', 'bob:hash'],
                nested: { token: 'secret' },
            })
        ).toEqual({
            users: [
                `alice:${INGRESS_SECRET_MASK}`,
                `bob:${INGRESS_SECRET_MASK}`,
            ],
            nested: { token: INGRESS_SECRET_MASK },
        })
    })

    it('resolves a masked entry, and refuses a bare mask or one with no stored match', async () => {
        await expect(
            Effect.runPromise(
                unmaskMiddlewareConfig(
                    { users: ['alice:hash'] },
                    { users: [`alice:${INGRESS_SECRET_MASK}`] }
                )
            )
        ).resolves.toEqual({ users: ['alice:hash'] })

        const bare = await failureOf(
            unmaskMiddlewareConfig(
                { users: ['alice:hash'] },
                { users: [INGRESS_SECRET_MASK] }
            )
        )
        expect(bare).toBeInstanceOf(FleetInvalid)

        const unmatched = await failureOf(
            unmaskMiddlewareConfig(
                { users: ['alice:hash'] },
                { users: [`carol:${INGRESS_SECRET_MASK}`] }
            )
        )
        expect(unmatched).toBeInstanceOf(FleetInvalid)
    })
})
