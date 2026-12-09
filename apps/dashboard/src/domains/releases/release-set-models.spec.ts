import { describe, expect, it } from 'vitest'

import type {
    ReleaseSetMember,
    ReleaseSetRollbackResult,
    ReleaseSetWave,
} from '@deployer/bff-contracts'

import {
    releaseSetCanRollback,
    releaseSetListInput,
    releaseSetPercent,
    releaseSetProgress,
    releaseSetProgressSentence,
    releaseSetStatusLabel,
    releaseSetStatusTone,
    releaseSetUnread,
    rollbackOutcome,
    waveRows,
} from './release-set-models'

function member(input: {
    serviceId: string
    status: ReleaseSetMember['status']
    serviceName?: string | null
    deploymentId?: string | null
    error?: string | null
}): ReleaseSetMember {
    return {
        serviceId: input.serviceId,
        serviceName: input.serviceName ?? null,
        deploymentId: input.deploymentId ?? null,
        status: input.status,
        error: input.error ?? null,
    }
}

function wave(index: number, members: ReleaseSetMember[]): ReleaseSetWave {
    return { index, members }
}

describe('releaseSetProgress', () => {
    it('counts every member of every wave by what it is doing', () => {
        const set = {
            waves: [
                wave(0, [
                    member({ serviceId: 'a', status: 'success' }),
                    member({ serviceId: 'b', status: 'failed' }),
                    member({ serviceId: 'c', status: 'cancelled' }),
                ]),
                wave(1, [
                    member({ serviceId: 'd', status: 'building' }),
                    member({ serviceId: 'e', status: 'deploying' }),
                    member({ serviceId: 'f', status: 'queued' }),
                    member({ serviceId: 'g', status: 'pending' }),
                    member({ serviceId: 'h', status: 'awaiting_approval' }),
                ]),
            ],
        }

        expect(releaseSetProgress(set)).toEqual({
            total: 8,
            pending: 3,
            running: 2,
            succeeded: 1,
            failed: 2,
        })
    })

    it('answers zeros for a set with no waves instead of inventing one', () => {
        expect(releaseSetProgress({ waves: [] })).toEqual({
            total: 0,
            pending: 0,
            running: 0,
            succeeded: 0,
            failed: 0,
        })
        expect(releaseSetPercent(releaseSetProgress({ waves: [] }))).toBe(0)
    })

    it('turns successful members into the bar percentage', () => {
        expect(
            releaseSetPercent({
                total: 3,
                pending: 0,
                running: 0,
                succeeded: 1,
                failed: 2,
            })
        ).toBe(33)
    })

    it('states the same counts in words', () => {
        expect(
            releaseSetProgressSentence({
                total: 5,
                pending: 2,
                running: 1,
                succeeded: 2,
                failed: 0,
            })
        ).toBe('2 of 5 services live · 1 running · 2 waiting')
    })
})

describe('releaseSetCanRollback', () => {
    const success = wave(0, [
        member({ serviceId: 'a', status: 'success' }),
        member({ serviceId: 'b', status: 'failed' }),
    ])

    it('is false while the set is queued or running, even with a success', () => {
        expect(
            releaseSetCanRollback({ status: 'running', waves: [success] })
        ).toBe(false)
        expect(
            releaseSetCanRollback({ status: 'queued', waves: [success] })
        ).toBe(false)
    })

    it('is true once a settled set has at least one successful member', () => {
        expect(
            releaseSetCanRollback({ status: 'partial', waves: [success] })
        ).toBe(true)
        expect(
            releaseSetCanRollback({
                status: 'cancelled',
                waves: [
                    wave(0, [member({ serviceId: 'a', status: 'success' })]),
                ],
            })
        ).toBe(true)
    })

    it('is false when nothing succeeded', () => {
        expect(
            releaseSetCanRollback({
                status: 'failed',
                waves: [
                    wave(0, [
                        member({ serviceId: 'a', status: 'failed' }),
                        member({ serviceId: 'b', status: 'cancelled' }),
                    ]),
                ],
            })
        ).toBe(false)
    })
})

describe('waveRows', () => {
    it('orders waves, words each member and links a deployment when there is one', () => {
        const rows = waveRows({
            waves: [
                wave(1, [
                    member({
                        serviceId: 'bbbb2222-0000-4000-8000-000000000002',
                        status: 'failed',
                        error: 'build failed',
                        deploymentId: 'deployment-b',
                    }),
                ]),
                wave(0, [
                    member({
                        serviceId: 'aaaa1111-0000-4000-8000-000000000001',
                        status: 'success',
                        serviceName: 'api',
                        deploymentId: 'deployment-a',
                    }),
                ]),
            ],
        })

        expect(rows.map((row) => row.title)).toEqual(['Wave 1', 'Wave 2'])
        expect(rows[0]?.members[0]).toMatchObject({
            serviceId: 'aaaa1111-0000-4000-8000-000000000001',
            label: 'api',
            word: 'Live',
            tone: 'live',
            deploymentHref: '/releases/deployment-a',
            error: null,
        })
        expect(rows[1]?.members[0]).toMatchObject({
            label: 'Service bbbb2222',
            word: 'Failed',
            tone: 'fault',
            error: 'build failed',
        })
        expect(rows[1]?.members[0]?.deploymentId).toBe('deployment-b')
    })

    it('leaves the link absent when the member has no deployment yet', () => {
        const rows = waveRows({
            waves: [wave(0, [member({ serviceId: 'a', status: 'queued' })])],
        })
        expect(rows[0]?.members[0]).toMatchObject({
            label: 'Service a',
            deploymentHref: null,
            error: null,
        })
    })
})

describe('rollbackOutcome', () => {
    const partial: ReleaseSetRollbackResult = {
        releaseSetId: 'set-1',
        status: 'partial',
        rolledBack: [
            {
                serviceId: 'aaaa1111-0000-4000-8000-000000000001',
                deploymentId: 'deployment-old',
                targetId: 'target-2222',
                releaseId: 'release-3333',
            },
        ],
        failed: [
            {
                serviceId: 'bbbb2222-0000-4000-8000-000000000002',
                deploymentId: null,
                reason: 'No earlier successful release was found.',
            },
        ],
        message: 'One of two services was rolled back.',
    }

    it('splits a partial result and words both lists', () => {
        const outcome = rollbackOutcome(partial)

        expect(outcome.word).toBe('Rollback started')
        expect(outcome.tone).toBe('motion')
        expect(outcome.headline).toBe(
            '1 rollback started and is still running; 1 failed.'
        )
        expect(outcome.rolledBack).toHaveLength(1)
        expect(outcome.rolledBack[0]?.label).toBe('Service aaaa1111')
        expect(outcome.rolledBack[0]?.status).toBeNull()
        expect(outcome.rolledBack[0]?.stateWord).toBe('Started')
        expect(outcome.rolledBack[0]?.sentence).toContain('rollback started')
        expect(outcome.failed).toHaveLength(1)
        expect(outcome.failed[0]).toMatchObject({
            reason: 'No earlier successful release was found.',
        })
        expect(outcome.failed[0]?.sentence).toContain(
            'No earlier successful release was found.'
        )
    })

    it('only says "was rolled back" when the rollback deployment succeeded', () => {
        const outcome = rollbackOutcome({
            ...partial,
            status: 'succeeded',
            failed: [],
            rolledBack: [
                { ...partial.rolledBack[0]!, status: 'succeeded' },
            ],
        })

        expect(outcome.word).toBe('Rolled back')
        expect(outcome.tone).toBe('live')
        expect(outcome.headline).toBe('1 service was rolled back.')
        expect(outcome.rolledBack[0]?.sentence).toContain(
            'was rolled back to deployment target-2'
        )
        expect(outcome.rolledBack[0]?.stateWord).toBe('Rolled back')
    })

    it('reports a queued or awaiting-approval rollback as started, not restored', () => {
        const outcome = rollbackOutcome({
            ...partial,
            status: 'succeeded',
            failed: [],
            rolledBack: [
                { ...partial.rolledBack[0]!, status: 'awaiting_approval' },
            ],
        })

        expect(outcome.status).toBe('in_progress')
        expect(outcome.word).toBe('Rollback started')
        expect(outcome.rolledBack[0]?.stateWord).toBe('Needs approval')
        expect(outcome.rolledBack[0]?.sentence).toContain(
            'rollback started (release release-) and needs approval'
        )
        expect(outcome.headline).toContain('still running')
    })

    it('moves a failed rollback deployment to the failed list without claiming a restore', () => {
        const outcome = rollbackOutcome({
            ...partial,
            status: 'partial',
            failed: [],
            rolledBack: [{ ...partial.rolledBack[0]!, status: 'failed' }],
        })

        expect(outcome.status).toBe('partial')
        expect(outcome.rolledBack).toHaveLength(0)
        expect(outcome.failed).toHaveLength(1)
        expect(outcome.failed[0]?.stateWord).toBe('Rollback failed')
        expect(outcome.failed[0]?.sentence).toContain(
            'failed; the service was not restored'
        )
    })

    it('says no service was rolled back when every member failed', () => {
        const outcome = rollbackOutcome({
            ...partial,
            status: 'failed',
            rolledBack: [],
            failed: [
                ...partial.failed,
                {
                    serviceId: 'cccc3333-0000-4000-8000-000000000003',
                    deploymentId: 'deployment-c',
                    reason: 'The target is gone.',
                },
            ],
        })

        expect(outcome.headline).toBe('No service was rolled back; 2 failed.')
        expect(outcome.failed).toHaveLength(2)
    })

    it('does not claim completion when the runtime reported no deployment state', () => {
        const outcome = rollbackOutcome({
            ...partial,
            status: 'succeeded',
            failed: [],
        })

        expect(outcome.headline).toBe(
            '1 rollback started and is still running.'
        )
        expect(outcome.word).toBe('Rollback started')
        expect(outcome.tone).toBe('motion')
    })
})

describe('release-set status words', () => {
    it('names the set status once, with the tone the mark draws', () => {
        expect(releaseSetStatusLabel('queued')).toBe('Queued')
        expect(releaseSetStatusLabel('succeeded')).toBe('Succeeded')
        expect(releaseSetStatusLabel('partial')).toBe('Partly succeeded')
        expect(releaseSetStatusTone('succeeded')).toBe('live')
        expect(releaseSetStatusTone('partial')).toBe('fault')
        expect(releaseSetStatusTone('cancelled')).toBe('idle')
        expect(releaseSetStatusTone('running')).toBe('motion')
    })
})

describe('releaseSetListInput', () => {
    it('leaves out defaults and an unfiltered environment', () => {
        expect(
            releaseSetListInput({
                env: 'all',
                service: '',
                limit: 20,
                offset: 0,
            })
        ).toEqual({ limit: 20, offset: 0 })
    })

    it('sends the filter that was set, trimmed', () => {
        expect(
            releaseSetListInput({
                env: 'production',
                service: ' aaaa1111-0000-4000-8000-000000000001 ',
                limit: 50,
                offset: 100,
            })
        ).toEqual({
            limit: 50,
            offset: 100,
            environment: 'production',
            serviceId: 'aaaa1111-0000-4000-8000-000000000001',
        })
    })
})

describe('releaseSetUnread', () => {
    it('names an unread source in words, never as a code', () => {
        expect(releaseSetUnread(['runtime', 'services'])).toEqual([
            'the deployment runtime',
            'service names',
        ])
        expect(releaseSetUnread([])).toEqual([])
    })
})
