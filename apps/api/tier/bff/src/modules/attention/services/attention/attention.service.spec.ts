import { Deferred, Effect, Fiber, Logger } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import { nodesContract, reachabilityContract } from '@deployer/fleet-contracts'
import { approvalContract } from '@deployer/identity-contracts'
import { serviceContract } from '@deployer/project-contracts'
import { deploymentContract } from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { RuntimeReadsPort } from '@/clients/service-clients.clients.port'

import {
    DEFAULT_SOURCE_TIMEOUT_MS,
    ScreenReadService,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import { BoardService } from '../../../board/services/board.service'
import { AttentionClientsPort } from '../../attention.clients.port'

import { AttentionStateService } from '../attention-state/attention-state.service'
import {
    ATTENTION_AGGREGATE_BUDGET_MS,
    AttentionService,
} from './attention.service'

import type { AttentionItem, Board } from '@deployer/bff-contracts'

import type { AttentionRow } from '../../attention-item.model'
import type { AttentionItemRepositoryShape } from '../../repositories/attention-item.repository'

const row = (severity: 'blocking' | 'action'): AttentionRow => ({
    userId: null,
    conditionId: 'incident:service:svc-1',
    fingerprint: 'incident:service:svc-1@1',
    kind: 'incident',
    sourceType: 'incident',
    sourceId: 'service:svc-1',
    projectId: null,
    serviceId: 'svc-1',
    severity,
    title: 'Service down — svc-1',
    detail: '1 notification channel',
    href: '/inbox/incidents/service%3Asvc-1%401',
    ownerCapability: 'audit:read',
    firstSeenAt: '2026-12-13T08:00:00.000Z',
    lastSeenAt: '2026-12-13T08:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
    dismissedAt: null,
    resolvedAt: null,
})

/** A client whose every procedure (and nested `.crud`) fails. */
const failingClient: unknown = new Proxy(
    function failingSource(): Effect.Effect<never, Error> {
        return Effect.fail(new Error('source is down'))
    },
    { get: () => failingClient }
)
const failingClients = {
    bindEffect: () => failingClient,
} as unknown as AttentionClientsPort['Service']

function run(
    service: AttentionService['Service'],
    state: AttentionStateService['Service']
) {
    return service
        .snooze(
            'user-1',
            'incident:service:svc-1@1',
            '2099-01-01T00:00:00.000Z'
        )
        .pipe(
            Effect.provideService(AttentionClientsPort, failingClients),
            Effect.provideService(AttentionStateService, state),
            Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
        )
}

describe('AttentionService blocking refusal', () => {
    it('refuses to quiet a blocking v2 row that only the store knows', async () => {
        const snooze = vi.fn(() => Effect.void)
        const state = { snooze } as unknown as AttentionStateService['Service']
        const repository = {
            findShared: () => Effect.succeed(row('blocking')),
        } as unknown as AttentionItemRepositoryShape
        const service = new AttentionService.live(new Map(), repository)

        await expect(
            Effect.runPromise(run(service, state))
        ).rejects.toMatchObject({ _tag: 'AttentionRowBlockingError' })
        expect(snooze).not.toHaveBeenCalled()
    })

    it('allows an action row the store reports', async () => {
        const snooze = vi.fn(() => Effect.void)
        const state = { snooze } as unknown as AttentionStateService['Service']
        const repository = {
            findShared: () => Effect.succeed(row('action')),
        } as unknown as AttentionItemRepositoryShape
        const service = new AttentionService.live(new Map(), repository)

        await expect(
            Effect.runPromise(run(service, state))
        ).resolves.toBeUndefined()
        expect(snooze).toHaveBeenCalledWith(
            'user-1',
            'incident:service:svc-1@1',
            expect.any(String)
        )
    })
})

type SourceLeg =
    | 'approvals'
    | 'admissions'
    | 'services'
    | 'deployments'
    | 'nodes'
    | 'ingress'

const SOURCE_LEGS: readonly SourceLeg[] = [
    'approvals',
    'admissions',
    'services',
    'deployments',
    'nodes',
    'ingress',
]

const EMPTY_PAYLOAD: Record<SourceLeg, unknown> = {
    approvals: { data: [] },
    admissions: { items: [] },
    services: { data: [] },
    deployments: { data: [] },
    nodes: { items: [] },
    ingress: null,
}

/** Six contract-specific client legs, each independently controllable. */
function clientsWith(
    overrides: Partial<Record<SourceLeg, Effect.Effect<unknown, never, never>>> = {}
): AttentionClientsPort['Service'] {
    const leg = (name: SourceLeg) =>
        overrides[name] ?? Effect.succeed(EMPTY_PAYLOAD[name])
    const approval = { list: () => leg('approvals') }
    const nodes = {
        listAdmissionRequests: () => leg('admissions'),
        listServers: () => leg('nodes'),
    }
    const reachability = { getIngress: () => leg('ingress') }
    const services = { list: () => leg('services') }
    const deployments = { list: () => leg('deployments') }

    return {
        bindEffect: (_audience: string, contract: unknown) => {
            if (contract === approvalContract) return approval
            if (contract === nodesContract) return nodes
            if (contract === reachabilityContract) return reachability
            if (contract === serviceContract) return { crud: services }
            if (contract === deploymentContract) return deployments
            throw new Error('unexpected contract')
        },
    } as unknown as AttentionClientsPort['Service']
}

function warningLogger(warnings: string[]): Logger.Logger<unknown, undefined> {
    return Logger.make<unknown, undefined>(({ logLevel, message }) => {
        if (logLevel !== 'Warn') return
        const parts = Array.isArray(message) ? message : [message]
        warnings.push(parts.map(String).join(' '))
    })
}

function sleepingLeg(
    leg: SourceLeg,
    finished: SourceLeg[]
): Effect.Effect<unknown, never, never> {
    return Effect.sleep('1500 millis').pipe(
        Effect.tap(() => Effect.sync(() => finished.push(leg))),
        Effect.as(EMPTY_PAYLOAD[leg])
    )
}

describe('AttentionService fan-out', () => {
    it('keeps the aggregate budget above the per-leg budget', () => {
        expect(ATTENTION_AGGREGATE_BUDGET_MS).toBe(2_500)
        expect(ATTENTION_AGGREGATE_BUDGET_MS).toBeGreaterThan(
            DEFAULT_SOURCE_TIMEOUT_MS
        )
    })

    it('runs the six source legs concurrently under one leg budget', async () => {
        const finished: SourceLeg[] = []
        const overrides = Object.fromEntries(
            SOURCE_LEGS.map((leg) => [leg, sleepingLeg(leg, finished)])
        ) as Record<SourceLeg, Effect.Effect<unknown, never, never>>
        const service = new AttentionService.live()
        const outcome = await Effect.runPromise(
            Effect.gen(function* () {
                const done = yield* Deferred.make<{
                    items: AttentionItem[]
                    sections: Section[]
                }>()
                const fiber = yield* Effect.forkChild(
                    service
                        .conditions()
                        .pipe(Effect.tap((value) => Deferred.succeed(done, value)))
                )
                yield* TestClock.adjust('1500 millis')
                for (let i = 0; i < 5 && !Deferred.isDoneUnsafe(done); i += 1) {
                    yield* Effect.yieldNow
                }
                const completed = yield* Deferred.isDone(done)
                const value = completed ? yield* Deferred.await(done) : null
                yield* Fiber.interrupt(fiber)
                return { completed, value, finished: [...finished] }
            }).pipe(
                Effect.provideService(AttentionClientsPort, clientsWith(overrides)),
                Effect.provide(TestClock.layer())
            )
        )

        expect(outcome.completed).toBe(true)
        expect(outcome.finished.sort()).toEqual([...SOURCE_LEGS].sort())
        expect(outcome.value?.sections.map((section) => section.name)).toEqual(
            SOURCE_LEGS
        )
        expect(outcome.value?.sections.every((section) => section.ok)).toBe(
            true
        )
    })

    it('records timed-out legs and logs one breakdown warning', async () => {
        const warnings: string[] = []
        const service = new AttentionService.live()
        const result = await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(service.conditions())
                yield* TestClock.adjust('2000 millis')
                return yield* Fiber.join(fiber)
            }).pipe(
                Effect.provideService(
                    AttentionClientsPort,
                    clientsWith({
                        deployments: Effect.sleep('10 seconds'),
                    })
                ),
                Effect.provide(TestClock.layer()),
                Effect.provide(Logger.layer([warningLogger(warnings)]))
            )
        )

        expect(result.sections).toHaveLength(6)
        expect(
            result.sections.find((section) => section.name === 'deployments')
        ).toMatchObject({
            name: 'deployments',
            ok: false,
            reason: 'timed out after 2000ms',
            timedOut: true,
            budgetMs: 2_000,
        })
        expect(
            result.sections
                .filter((section) => section.name !== 'deployments')
                .every((section) => section.ok)
        ).toBe(true)

        const breakdowns = warnings.filter((warning) =>
            warning.includes('Attention fan-out')
        )
        expect(breakdowns).toHaveLength(1)
        expect(breakdowns[0]).toContain('leg=deployments')
        expect(breakdowns[0]).toContain('leg=approvals')
        expect(breakdowns[0]).toContain('timedOut=true')
        expect(breakdowns[0]).toMatch(/latencyMs=\d+/)
        expect(
            warnings.some(
                (warning) =>
                    warning.includes(
                        'Source "deployments" not read: timed out after 2000ms'
                    ) && warning.includes('budgetMs=2000')
            )
        ).toBe(true)
    })

    it('loads user state alongside the source fan-out', async () => {
        const finished: SourceLeg[] = []
        const overrides = Object.fromEntries(
            SOURCE_LEGS.map((leg) => [leg, sleepingLeg(leg, finished)])
        ) as Record<SourceLeg, Effect.Effect<unknown, never, never>>
        const state = {
            load: () =>
                Effect.sleep('1500 millis').pipe(
                    Effect.as({
                        seenAt: null,
                        snoozed: {},
                        dismissed: [],
                    })
                ),
        } as unknown as AttentionStateService['Service']
        const service = new AttentionService.live()
        const outcome = await Effect.runPromise(
            Effect.gen(function* () {
                const done = yield* Deferred.make<{
                    items: AttentionItem[]
                    sections: Section[]
                    generatedAt: string
                }>()
                const fiber = yield* Effect.forkChild(
                    service
                        .list('user-1', 'open')
                        .pipe(Effect.tap((value) => Deferred.succeed(done, value)))
                )
                yield* TestClock.adjust('1500 millis')
                for (let i = 0; i < 5 && !Deferred.isDoneUnsafe(done); i += 1) {
                    yield* Effect.yieldNow
                }
                const completed = yield* Deferred.isDone(done)
                const value = completed ? yield* Deferred.await(done) : null
                yield* Fiber.interrupt(fiber)
                return { completed, value }
            }).pipe(
                Effect.provideService(
                    AttentionClientsPort,
                    clientsWith(overrides)
                ),
                Effect.provideService(AttentionStateService, state),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never),
                Effect.provide(TestClock.layer())
            )
        )

        expect(outcome.completed).toBe(true)
        expect(outcome.value?.items).toEqual([])
        expect(outcome.value?.sections.every((section) => section.ok)).toBe(
            true
        )
    })

    it('keeps the Board needsYou block when one leg times out at its budget', async () => {
        const service = new AttentionService.live()
        const state = {
            load: () =>
                Effect.succeed({
                    seenAt: null,
                    snoozed: {},
                    dismissed: [],
                }),
        } as unknown as AttentionStateService['Service']
        const screenRead = {
            listDeployments: () =>
                Effect.succeed({
                    data: [],
                    meta: { total: 0, limit: 50, offset: 0, hasMore: false },
                }),
        } as unknown as ScreenReadService['Service']
        const board = new BoardService.live()
        const outcome = await Effect.runPromise(
            Effect.gen(function* () {
                const done = yield* Deferred.make<Board>()
                const fiber = yield* Effect.forkChild(
                    board
                        .compose('user-1')
                        .pipe(Effect.tap((value) => Deferred.succeed(done, value)))
                )
                yield* TestClock.adjust('2000 millis')
                for (let i = 0; i < 5 && !Deferred.isDoneUnsafe(done); i += 1) {
                    yield* Effect.yieldNow
                }
                const completed = yield* Deferred.isDone(done)
                const value = completed ? yield* Deferred.await(done) : null
                yield* Fiber.interrupt(fiber)
                return { completed, value }
            }).pipe(
                Effect.provideService(ScreenReadService, screenRead),
                Effect.provideService(AttentionService, service),
                Effect.provideService(
                    AttentionClientsPort,
                    clientsWith({ deployments: Effect.sleep('10 seconds') })
                ),
                Effect.provideService(AttentionStateService, state),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never),
                Effect.provideService(RuntimeReadsPort, {} as never),
                Effect.provide(TestClock.layer()),
                Effect.provide(Logger.layer([warningLogger([])]))
            )
        )

        expect(outcome.completed).toBe(true)
        expect(outcome.value?.notChecked).not.toContain('needsYou')
        expect(outcome.value?.needsYou).toEqual([])
    })
})
