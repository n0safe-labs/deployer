import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'
import type {
    ActivityDeltaRecord,
    AttentionDeltaRecord,
    BriefMarkRecord,
    DeploymentDeltaRecord,
} from '../brief.model'
import {
    BriefRepository,
    type BriefActivityQuery,
    type BriefFaultsResult,
    type BriefRepositoryShape,
} from '../repositories/brief.repository'

import { BriefService, type BriefServiceReads } from './brief.service'

/**
 * In-memory stand-ins keyed like the SQL: the half-open window filters with
 * string comparison (`>= from`, `< to`, the same order ISO timestamps sort
 * in), the mark upserts one row per user, and faults split new/resolved.
 * No database is involved (the harness needs Docker).
 */

const inHalfOpen = (
    at: string,
    window: { from: string; to: string }
): boolean => at >= window.from && at < window.to

function makeRepository(seed: {
    mark: BriefMarkRecord | null
    deployments?: DeploymentDeltaRecord[]
    activity?: ActivityDeltaRecord[]
    faults?: AttentionDeltaRecord[]
    failDeployments?: boolean
}) {
    let mark = seed.mark
    const calls = {
        deployments: 0,
        activity: 0,
        faults: 0,
    }

    const repository: BriefRepositoryShape = {
        findMark: () => Effect.succeed(mark),
        upsertMark: (_userId, seenAt) => {
            mark = {
                userId: _userId,
                lastSeenAt: seenAt.toISOString(),
                updatedAt: seenAt.toISOString(),
            }
            return Effect.succeed(mark)
        },
        listDeployments: (window, limit) => {
            calls.deployments += 1
            if (seed.failDeployments === true) {
                return Effect.fail(new Error('deployments table gone') as never)
            }
            const terminal = new Set(['success', 'failed', 'cancelled'])
            const items = (seed.deployments ?? []).filter((row) => {
                const at = row.deployCompletedAt ?? row.updatedAt
                return (
                    inHalfOpen(at, window) ||
                    (terminal.has(row.status) &&
                        inHalfOpen(row.updatedAt, window))
                )
            })
            return Effect.succeed({
                items: items.slice(0, limit),
                total: items.length,
            })
        },
        listActivity: (input: BriefActivityQuery) => {
            calls.activity += 1
            const kinds = new Set(input.kinds)
            const items = (seed.activity ?? []).filter(
                (row) =>
                    kinds.has(row.kind) &&
                    inHalfOpen(row.createdAt, input.window)
            )
            return Effect.succeed({
                items: items.slice(0, input.limit),
                total: items.length,
            })
        },
        listFaults: (
            window,
            limit
        ): Effect.Effect<BriefFaultsResult, never> => {
            calls.faults += 1
            const fresh = (seed.faults ?? []).filter((row) =>
                inHalfOpen(row.firstSeenAt, window)
            )
            const resolved = (seed.faults ?? []).filter(
                (row) =>
                    row.resolvedAt !== null &&
                    inHalfOpen(row.resolvedAt, window)
            )
            return Effect.succeed({
                newItems: fresh.slice(0, limit),
                resolvedItems: resolved.slice(0, limit),
                newTotal: fresh.length,
                resolvedTotal: resolved.length,
            })
        },
    }
    return { repository, calls, currentMark: () => mark }
}

function makeService(
    seed: Parameters<typeof makeRepository>[0],
    users: {
        readonly data: readonly { id: string; name: string }[]
    } | null = { data: [{ id: 'actor-1', name: 'Ada Lovelace' }] }
) {
    const repo = makeRepository(seed)
    const reads = {
        listUsers: vi.fn(() =>
            users === null
                ? Effect.fail(new Error('identity down'))
                : Effect.succeed(users)
        ),
    }
    const service = new BriefService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, BriefServiceReads>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    BriefRepository,
                    repo.repository as never
                ),
                Effect.provideService(ScreenReadService, reads as never),
                Effect.provideService(DatabasePort, { db: {} } as never),
                Effect.provideService(IdentityReadsPort, {} as never)
            )
        )
    return { service, run, repo, reads }
}

const iso = (offsetMs: number): string =>
    new Date(Date.now() + offsetMs).toISOString()

const markAt = (at: string): BriefMarkRecord => ({
    userId: 'user-1',
    lastSeenAt: at,
    updatedAt: at,
})

const deploymentRow = (
    overrides: Partial<DeploymentDeltaRecord> = {}
): DeploymentDeltaRecord => ({
    id: 'dep-1',
    containerName: 'api-1',
    environment: 'production',
    status: 'success',
    deployCompletedAt: iso(-60_000),
    updatedAt: iso(-60_000),
    ...overrides,
})

const activityRow = (
    overrides: Partial<ActivityDeltaRecord> = {}
): ActivityDeltaRecord => ({
    id: 'evt-1',
    kind: 'service_created',
    projectId: 'proj-1',
    resourceLabel: 'api',
    href: '/services/svc-1',
    detail: null,
    actorId: 'actor-1',
    createdAt: iso(-60_000),
    ...overrides,
})

describe('BriefService.get — first visit', () => {
    it('reports firstVisit with no window and a reason on every section, reading no source', async () => {
        const { service, run, repo } = makeService({ mark: null })

        const brief = await run(service.get('user-1'))

        expect(brief.firstVisit).toBe(true)
        expect(brief.window).toBeNull()
        expect(brief.empty).toBe(false)
        expect(brief.sections).toHaveLength(5)
        expect(
            brief.sections.every(
                (s) =>
                    !s.ok &&
                    s.total === 0 &&
                    s.items.length === 0 &&
                    s.reason === 'no earlier visit recorded'
            )
        ).toBe(true)
        expect(repo.calls).toEqual({ deployments: 0, activity: 0, faults: 0 })
    })
})

describe('BriefService.get — empty but successful', () => {
    it('says nothing changed when every source answered zero', async () => {
        const from = iso(-3_600_000)
        const { service, run } = makeService({ mark: markAt(from) })

        const brief = await run(service.get('user-1'))

        expect(brief.firstVisit).toBe(false)
        expect(brief.window?.from).toBe(from)
        expect(brief.empty).toBe(true)
        expect(brief.sections.every((s) => s.ok && s.total === 0)).toBe(true)
    })
})

describe('BriefService.get — window edges', () => {
    it('includes the mark instant, excludes before it', async () => {
        const from = iso(-3_600_000)
        const { service, run } = makeService({
            mark: markAt(from),
            deployments: [
                deploymentRow({
                    id: 'at-mark',
                    deployCompletedAt: from,
                    updatedAt: from,
                }),
                deploymentRow({
                    id: 'before-mark',
                    deployCompletedAt: iso(-3_600_001),
                    updatedAt: iso(-3_600_001),
                }),
                deploymentRow({ id: 'inside' }),
            ],
            activity: [
                activityRow({ id: 'svc-at-mark', createdAt: from }),
                activityRow({ id: 'svc-before', createdAt: iso(-3_600_001) }),
            ],
        })

        const brief = await run(service.get('user-1'))

        const deployments = brief.sections.find((s) => s.key === 'deployments')
        expect(deployments?.total).toBe(2)
        expect(deployments?.items.map((i) => i.id).sort()).toEqual([
            'at-mark',
            'inside',
        ])
        const services = brief.sections.find((s) => s.key === 'services')
        expect(services?.total).toBe(1)
        expect(services?.items[0]?.id).toBe('svc-at-mark')
        expect(brief.empty).toBe(false)
    })
})

describe('BriefService.get — section failure', () => {
    it('names the dead deployments source and keeps the other sections', async () => {
        const { service, run } = makeService({
            mark: markAt(iso(-3_600_000)),
            failDeployments: true,
            activity: [activityRow({ kind: 'config_applied' })],
        })

        const brief = await run(service.get('user-1'))

        const deployments = brief.sections.find((s) => s.key === 'deployments')
        expect(deployments?.ok).toBe(false)
        expect(deployments?.reason).toContain('deployments table gone')
        expect(deployments?.total).toBe(0)
        const config = brief.sections.find((s) => s.key === 'config')
        expect(config?.ok).toBe(true)
        expect(config?.total).toBe(1)
        expect(brief.empty).toBe(false)
    })
})

describe('BriefService.get — faults and members', () => {
    it('splits new blocking faults from resolutions, and names a resolved actor', async () => {
        const fresh: AttentionDeltaRecord = {
            id: 'att-1',
            kind: 'deployment',
            severity: 'blocking',
            title: 'Deployment failing',
            detail: 'api keeps failing',
            href: '/releases?run=run-1',
            firstSeenAt: iso(-120_000),
            resolvedAt: null,
        }
        const resolved: AttentionDeltaRecord = {
            ...fresh,
            id: 'att-2',
            firstSeenAt: iso(-7_200_000),
            resolvedAt: iso(-60_000),
        }
        const { service, run } = makeService({
            mark: markAt(iso(-3_600_000)),
            faults: [fresh, resolved],
            activity: [
                activityRow({
                    id: 'evt-member',
                    kind: 'member_added',
                    actorId: 'actor-1',
                    href: '/projects/proj-1',
                    resourceLabel: null,
                }),
            ],
        })

        const brief = await run(service.get('user-1'))

        const faults = brief.sections.find((s) => s.key === 'faults')
        expect(faults?.total).toBe(2)
        expect(faults?.items.map((i) => [i.id, i.tone])).toEqual([
            ['att-2:resolved', 'good'],
            ['att-1', 'bad'],
        ])
        const members = brief.sections.find((s) => s.key === 'members')
        expect(members?.items[0]?.title).toBe('Ada Lovelace added a member')
    })

    it('a failed identity read degrades the member title, not the section', async () => {
        const { service, run } = makeService(
            {
                mark: markAt(iso(-3_600_000)),
                activity: [
                    activityRow({
                        id: 'evt-member',
                        kind: 'member_added',
                        actorId: 'actor-1',
                        resourceLabel: null,
                    }),
                ],
            },
            null
        )

        const brief = await run(service.get('user-1'))

        const members = brief.sections.find((s) => s.key === 'members')
        expect(members?.ok).toBe(true)
        expect(members?.items[0]?.title).toBe('A member was added')
    })
})

describe('BriefService.ack', () => {
    it('stamps the mark with the server time and the next get diffs from it', async () => {
        const { service, run, repo } = makeService({
            mark: markAt(iso(-3_600_000)),
            deployments: [deploymentRow()],
        })

        const before = await run(service.ack('user-1'))
        expect(Date.parse(before.seenAt)).toBeGreaterThan(
            Date.parse(iso(-3_600_000))
        )
        expect(repo.currentMark()?.lastSeenAt).toBe(before.seenAt)

        const brief = await run(service.get('user-1'))
        expect(brief.window?.from).toBe(before.seenAt)
        expect(brief.empty).toBe(true)
    })
})
