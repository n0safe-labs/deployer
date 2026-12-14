import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { IngressConfigSnapshotRow } from '@deployer/schema/global/traefik/ingress'
import type { TrafficPolicyReportView } from '@deployer/shared/core/modules/platform-ingress/services/traffic-policy-report/traffic-policy-report'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { FleetDb } from '@/core/database/fleet-db'
import { FleetInvalid } from '@/core/fleet.errors'

import {
    IngressStore,
    type IngressStoreShape,
    type RouteRow,
} from '../repositories/ingress.repository'

import { IngressService } from './ingress.service'

import type { BoundaryGroupPolicy } from '../repositories/ingress.repository'

type StoredRoute = { route: RouteRow; serviceName: string }

const route = (
    overrides: Partial<RouteRow> & { name: string; visibility: string }
): StoredRoute => {
    const now = new Date('2026-12-10T09:00:00.000Z')
    return {
        route: {
            id: `route-${overrides.name}`,
            owner: 'operator',
            source: 'platform',
            sourceRef: null,
            serviceId: 'service-1',
            port: 3000,
            externalUrl: null,
            protocol: 'http',
            matcher: { hosts: [`${overrides.name}.example.com`] },
            priority: null,
            chains: [],
            tls: 'inherit',
            redirects: [],
            split: null,
            enabled: true,
            rowVersion: 1,
            createdAt: now,
            updatedAt: now,
            ...overrides,
        },
        serviceName: `${overrides.name}-svc`,
    }
}

type PublishInput = Parameters<IngressStoreShape['publishLanePublications']>[0]

function harness(
    initialRoutes: readonly StoredRoute[],
    groupPolicies: ReadonlyMap<string, BoundaryGroupPolicy> = new Map()
) {
    let activeLanes: {
        envKind: string
        lane: string
        hash: string
        publishedAt: Date
    }[] = []
    let snapshot: IngressConfigSnapshotRow | null = null
    const publishes: PublishInput[] = []
    let reports: readonly TrafficPolicyReportView[] = []

    const store = {
        listRoutes: () => Effect.succeed([...initialRoutes]),
        groupPoliciesForServices: () => Effect.succeed(groupPolicies),
        recordTrafficPolicyReports: (
            input: readonly TrafficPolicyReportView[]
        ) => {
            reports = [...input]
            return Effect.void
        },
        listDefinitions: () => Effect.succeed([]),
        listValuesFor: () => Effect.succeed([]),
        listChains: () => Effect.succeed([]),
        serviceNames: () => Effect.succeed(new Map<string, string>()),
        listActiveLanePublications: () => Effect.succeed(activeLanes),
        findActiveSnapshot: () => Effect.succeed(snapshot),
        publishLanePublications: (input: PublishInput) => {
            publishes.push(input)
            activeLanes = input.lanes.map((lane) => ({
                envKind: input.envKind,
                lane: lane.lane,
                hash: lane.hash,
                publishedAt: new Date('2026-12-10T09:10:00.000Z'),
            }))
            snapshot = {
                id: '11111111-1111-4111-8111-111111111111',
                envKind: input.envKind,
                hash: input.hash,
                content: input.content,
                reason: input.reason,
                actor: input.actor,
                source: 'publish',
                restoredFrom: null,
                active: true,
                createdAt: new Date('2026-12-10T09:10:00.000Z'),
            }
            return Effect.succeed(snapshot)
        },
    } as unknown as IngressStoreShape

    return { store, publishes, reports: () => reports }
}

const publish = (store: IngressStoreShape) =>
    Effect.runPromise(
        Effect.provideService(
            Effect.provideService(
                Effect.provideService(
                    new IngressService.live().publish({
                        envKind: 'production',
                        reason: 'test publish',
                    }),
                    IngressStore,
                    store
                ),
                // The fake store never reads these; the repository shape's requirement channel
                // still names the database tags, so the test provides inert ones.
                DatabasePort,
                { db: {} } as never
            ),
            FleetDb,
            {} as never
        )
    )

const failureOf = async (store: IngressStoreShape) => {
    try {
        await publish(store)
        return null
    } catch (error) {
        return error
    }
}

const httpOf = (input: PublishInput, lane: string) => {
    const document = input.lanes.find((entry) => entry.lane === lane)?.document
    return (document as { http: { routers: Record<string, unknown> } }).http
}

describe('IngressService.publish', () => {
    it('compiles one document per lane on its own entrypoint', async () => {
        const { store, publishes } = harness([
            route({ name: 'internal', visibility: 'private' }),
            route({ name: 'shop', visibility: 'public' }),
        ])

        const result = await publish(store)

        expect(result.noop).toBe(false)
        expect(publishes).toHaveLength(1)
        const input = publishes[0]
        if (input === undefined) throw new Error('no publish recorded')

        expect(input.lanes.map((lane) => lane.lane)).toEqual([
            'local',
            'private',
            'public',
        ])
        // Exactly one active write per lane; the partial unique index backs this at the DB.
        expect(new Set(input.lanes.map((lane) => lane.lane)).size).toBe(
            input.lanes.length
        )

        expect(httpOf(input, 'local').routers).toMatchObject({
            'internal-local': { entryPoints: ['web'] },
            'shop-local': { entryPoints: ['web'] },
        })
        expect(httpOf(input, 'private').routers).toMatchObject({
            'internal-private': { entryPoints: ['private'] },
            'shop-private': { entryPoints: ['private'] },
        })
        expect(httpOf(input, 'public').routers).toEqual({
            'shop-public': expect.objectContaining({
                entryPoints: ['public'],
            }),
        })
        // The private route never appears on the public lane.
        expect(
            httpOf(input, 'public').routers['internal-public']
        ).toBeUndefined()
    })

    it('is a noop when every active lane hash and the snapshot hash match', async () => {
        const { store, publishes } = harness([
            route({ name: 'shop', visibility: 'public' }),
        ])

        const first = await publish(store)
        const second = await publish(store)

        expect(first.noop).toBe(false)
        expect(second.noop).toBe(true)
        expect(second.snapshotId).toBe(first.snapshotId)
        expect(publishes).toHaveLength(1)
    })

    it('writes the snapshot content alongside the lane documents', async () => {
        const { store, publishes } = harness([
            route({ name: 'shop', visibility: 'public' }),
        ])

        await publish(store)

        const input = publishes[0]
        if (input === undefined) throw new Error('no publish recorded')
        const content = input.content as {
            http: { routers: Record<string, unknown> }
            lanes: Record<string, unknown>
        }
        expect(content.http.routers).toMatchObject({
            'shop-local': expect.anything(),
            'shop-private': expect.anything(),
            'shop-public': expect.anything(),
        })
        expect(Object.keys(content.lanes)).toEqual([
            'local',
            'private',
            'public',
        ])
    })

    it('refuses to publish when nothing is enabled', async () => {
        const { store, publishes } = harness([])

        const error = await failureOf(store)

        expect(error).not.toBeNull()
        expect(publishes).toHaveLength(0)
        expect((error as { reason?: string }).reason).toContain(
            'no enabled route'
        )
    })

    it('records the boundary stance even when mutual TLS is not requested', async () => {
        const { store, reports } = harness(
            [route({ name: 'shop', visibility: 'public' })],
            new Map([
                [
                    'service-1',
                    {
                        groupId: '11111111-1111-4111-8111-111111111111',
                        stance: 'deny-all',
                        mutualTls: false,
                    },
                ],
            ])
        )

        await publish(store)

        expect(reports()).toEqual([
            expect.objectContaining({
                envKind: 'production',
                scopeKind: 'group',
                groupId: '11111111-1111-4111-8111-111111111111',
                mutualTls: false,
                ingressEnforced: true,
                workloadIdentity: 'none',
                enforcementState: 'enforced',
                reason: null,
            }),
        ])
    })

    it('refuses a publish when a group requires mutual TLS this dataplane cannot enforce', async () => {
        const { store, publishes, reports } = harness(
            [route({ name: 'shop', visibility: 'public' })],
            new Map([
                [
                    'service-1',
                    {
                        groupId: '11111111-1111-4111-8111-111111111111',
                        stance: 'allow-inside',
                        mutualTls: true,
                    },
                ],
            ])
        )

        const error = await failureOf(store)

        expect(error).toBeInstanceOf(FleetInvalid)
        expect((error as { reason?: string }).reason).toContain(
            'Mutual TLS cannot be claimed'
        )
        expect(publishes).toHaveLength(0)
        // The refusal is recorded before it is raised, so the console can show why.
        expect(reports()).toEqual([
            expect.objectContaining({
                mutualTls: true,
                workloadIdentity: 'unsupported',
                enforcementState: 'partial',
            }),
        ])
    })

    it('refuses to publish when a lane fails to compile', async () => {
        const { store, publishes } = harness([
            route({
                name: 'broken',
                visibility: 'public',
                matcher: { hosts: [] },
            }),
        ])

        const error = await failureOf(store)

        expect(error).not.toBeNull()
        expect(publishes).toHaveLength(0)
        expect((error as { reason?: string }).reason).toContain(
            "Refused to publish lane 'local'"
        )
    })
})
