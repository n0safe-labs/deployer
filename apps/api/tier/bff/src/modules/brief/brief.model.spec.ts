import { describe, expect, it } from 'vitest'

import {
    computeEmpty,
    deploymentTone,
    failedSection,
    firstVisitSections,
    inWindow,
    isTerminalDeploymentStatus,
    mergeFaultDeltas,
    okSection,
    toDeploymentDelta,
    toMemberDelta,
    toServiceDelta,
    type ActivityDeltaRecord,
    type AttentionDeltaRecord,
    type DeploymentDeltaRecord,
} from './brief.model'

const WINDOW = {
    from: '2026-12-14T09:00:00.000Z',
    to: '2026-12-14T17:00:00.000Z',
}

const deployment = (
    overrides: Partial<DeploymentDeltaRecord> = {}
): DeploymentDeltaRecord => ({
    id: '11111111-2222-4333-8444-555555555555',
    containerName: 'api-1',
    environment: 'production',
    status: 'success',
    deployCompletedAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
})

const activity = (
    overrides: Partial<ActivityDeltaRecord> = {}
): ActivityDeltaRecord => ({
    id: 'evt-1',
    kind: 'service_created',
    projectId: 'proj-1',
    resourceLabel: 'api',
    href: '/services/svc-1',
    detail: null,
    actorId: 'user-1',
    createdAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
})

const attention = (
    overrides: Partial<AttentionDeltaRecord> = {}
): AttentionDeltaRecord => ({
    id: 'att-1',
    kind: 'deployment',
    severity: 'blocking',
    title: 'Deployment failing',
    detail: 'api keeps failing',
    href: '/releases?run=run-1',
    firstSeenAt: '2026-12-14T10:00:00.000Z',
    resolvedAt: null,
    ...overrides,
})

describe('inWindow (half-open [from, to))', () => {
    it('includes the mark instant and excludes the now instant', () => {
        expect(inWindow(WINDOW.from, WINDOW)).toBe(true)
        expect(inWindow('2026-12-14T16:59:59.999Z', WINDOW)).toBe(true)
        expect(inWindow(WINDOW.to, WINDOW)).toBe(false)
    })

    it('excludes anything before the mark, and null', () => {
        expect(inWindow('2026-12-14T08:59:59.999Z', WINDOW)).toBe(false)
        expect(inWindow(null, WINDOW)).toBe(false)
    })
})

describe('deployment deltas', () => {
    it('reads success good, failed/cancelled bad, anything else neutral', () => {
        expect(deploymentTone('success')).toBe('good')
        expect(deploymentTone('failed')).toBe('bad')
        expect(deploymentTone('cancelled')).toBe('bad')
        expect(deploymentTone('deploying')).toBe('neutral')
        expect(isTerminalDeploymentStatus('success')).toBe(true)
        expect(isTerminalDeploymentStatus('queued')).toBe(false)
    })

    it('titles by container, else run prefix; detail is environment + status', () => {
        const named = toDeploymentDelta(deployment())
        expect(named).toMatchObject({
            title: 'api-1',
            detail: 'production · success',
            at: '2026-12-14T10:00:00.000Z',
            to: '/releases?run=11111111-2222-4333-8444-555555555555',
            tone: 'good',
        })
        const unnamed = toDeploymentDelta(
            deployment({
                containerName: null,
                status: 'failed',
                deployCompletedAt: null,
                updatedAt: '2026-12-14T11:00:00.000Z',
            })
        )
        expect(unnamed.title).toBe('run 11111111')
        expect(unnamed.at).toBe('2026-12-14T11:00:00.000Z')
        expect(unnamed.tone).toBe('bad')
    })
})

describe('activity deltas', () => {
    it('a created service is good, a deleted one neutral, both link as stored', () => {
        expect(toServiceDelta(activity())).toMatchObject({
            title: 'api',
            to: '/services/svc-1',
            tone: 'good',
        })
        expect(
            toServiceDelta(
                activity({ kind: 'service_deleted', resourceLabel: null })
            )
        ).toMatchObject({ title: 'Service deleted', tone: 'neutral' })
    })

    it('a member delta names the actor when resolved, else says a member', () => {
        expect(
            toMemberDelta(activity({ kind: 'member_added' }), 'Ada')
        ).toMatchObject({
            title: 'Ada added a member',
            tone: 'good',
        })
        expect(
            toMemberDelta(activity({ kind: 'member_added' }), null).title
        ).toBe('A member was added')
    })
})

describe('fault deltas', () => {
    it('splits new blocking (bad) from resolved (good), newest first', () => {
        const fresh = attention()
        const resolved = attention({
            id: 'att-2',
            firstSeenAt: '2026-12-14T08:00:00.000Z',
            resolvedAt: '2026-12-14T12:00:00.000Z',
        })
        const deltas = mergeFaultDeltas([fresh], [resolved], WINDOW)
        expect(deltas.map((delta) => [delta.id, delta.tone])).toEqual([
            ['att-2:resolved', 'good'],
            ['att-1', 'bad'],
        ])
        expect(deltas[1]).toMatchObject({
            kind: 'deployment',
            title: 'Deployment failing',
        })
    })

    it('a non-blocking new fault is neutral, and out-of-window rows drop', () => {
        const action = attention({ id: 'att-3', severity: 'action' })
        const stale = attention({
            id: 'att-4',
            firstSeenAt: '2026-12-14T08:00:00.000Z',
        })
        const deltas = mergeFaultDeltas([action, stale], [], WINDOW)
        expect(deltas).toHaveLength(1)
        expect(deltas[0]?.tone).toBe('neutral')
    })
})

describe('section shapes and the empty verdict', () => {
    it('a failed section is never empty evidence', () => {
        const failed = failedSection('deployments', 'deployments table gone')
        expect(failed).toMatchObject({
            ok: false,
            total: 0,
            items: [],
            reason: 'deployments table gone',
        })
        expect(computeEmpty([failed])).toBe(false)
    })

    it('empty requires every section ok at zero', () => {
        expect(
            computeEmpty([
                okSection('deployments', [], 0),
                okSection('faults', [], 0),
            ])
        ).toBe(true)
        expect(
            computeEmpty([
                okSection('deployments', [], 0),
                okSection(
                    'faults',
                    [
                        {
                            id: 'x',
                            kind: 'k',
                            title: 't',
                            detail: null,
                            at: WINDOW.from,
                            to: null,
                            tone: 'bad',
                        },
                    ],
                    1
                ),
            ])
        ).toBe(false)
    })

    it('first-visit sections name the missing mark and are not ok', () => {
        const sections = firstVisitSections()
        expect(sections).toHaveLength(5)
        expect(sections.every((s) => !s.ok && s.total === 0)).toBe(true)
        expect(sections.map((s) => s.reason)).toEqual(
            Array(5).fill('no earlier visit recorded')
        )
        expect(computeEmpty(sections)).toBe(false)
    })
})
