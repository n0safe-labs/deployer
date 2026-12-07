import { describe, expect, it } from 'vitest'

import type {
    DockerCleanupPolicy,
    DockerCleanupRun,
} from '@deployer/bff-contracts'

import {
    cleanupDraft,
    cleanupDraftErrors,
    cleanupExclusions,
    cleanupNextCheck,
    cleanupPolicyFromDraft,
    cleanupPolicyIsRunnable,
    cleanupReason,
} from './model'

const policy: DockerCleanupPolicy = {
    enabled: true,
    dryRun: false,
    diskThresholdPercent: 80,
    minFreeBytes: null,
    intervalSeconds: 6 * 60 * 60,
    minAgeHours: 24,
    danglingImagesOnly: true,
    scopes: {
        images: true,
        stoppedContainers: true,
        danglingVolumes: true,
        unusedNetworks: true,
        builderCache: true,
    },
    exclusions: ['deployer/app'],
}

function run(over: Partial<DockerCleanupRun>): DockerCleanupRun {
    return {
        id: '00000000-0000-4000-8000-000000000000',
        trigger: 'scheduled',
        status: 'completed',
        dryRun: false,
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: '2026-01-01T00:01:00.000Z',
        diskBefore: null,
        diskAfter: null,
        reclaimedBytes: 0,
        counts: {
            images: { planned: 0, removed: 0 },
            containers: { planned: 0, removed: 0 },
            volumes: { planned: 0, removed: 0 },
            networks: { planned: 0, removed: 0 },
            builderCache: { planned: 0, removed: 0 },
        },
        error: null,
        reason: null,
        ...over,
    }
}

describe('docker cleanup model', () => {
    it('turns an empty trigger into null and keeps zero free bytes', () => {
        const next = cleanupPolicyFromDraft({
            ...cleanupDraft(policy),
            diskThresholdPercent: '',
            minFreeBytes: '0',
            exclusions: 'deployer/app\n\n  postgres-data  ',
        })

        expect(next).not.toBeNull()
        expect(next?.diskThresholdPercent).toBeNull()
        expect(next?.minFreeBytes).toBe(0)
        expect(next?.exclusions).toEqual(['deployer/app', 'postgres-data'])
    })

    it('refuses an enabled policy with no way to trigger', () => {
        const errors = cleanupDraftErrors({
            ...cleanupDraft(policy),
            diskThresholdPercent: '',
            minFreeBytes: '',
        })

        expect(errors.diskThresholdPercent).toContain('disk threshold')
    })

    it('refuses an enabled policy with no scope', () => {
        const errors = cleanupDraftErrors({
            ...cleanupDraft(policy),
            scopes: {
                images: false,
                stoppedContainers: false,
                danglingVolumes: false,
                unusedNetworks: false,
                builderCache: false,
            },
        })

        expect(errors.scopes).toContain('at least one')
    })

    it('allows a disabled document with no trigger or scope', () => {
        expect(
            cleanupPolicyFromDraft({
                ...cleanupDraft(policy),
                enabled: false,
                diskThresholdPercent: '',
                minFreeBytes: '',
                scopes: {
                    images: false,
                    stoppedContainers: false,
                    danglingVolumes: false,
                    unusedNetworks: false,
                    builderCache: false,
                },
            })
        ).not.toBeNull()
    })

    it('names the line that is not a valid exclusion prefix', () => {
        expect(cleanupExclusions('deployer/app\nbad prefix\n')).toEqual([
            'deployer/app',
            'bad prefix',
        ])
        expect(
            cleanupDraftErrors({
                ...cleanupDraft(policy),
                exclusions: 'deployer/app\nbad prefix',
            }).exclusions
        ).toContain('bad prefix')
    })

    it('checks the interval and age bounds the runtime enforces', () => {
        const errors = cleanupDraftErrors({
            ...cleanupDraft(policy),
            intervalSeconds: '30',
            minAgeHours: '9000',
        })

        expect(errors.intervalSeconds).toContain('60 seconds')
        expect(errors.minAgeHours).toContain('8760')
    })

    it('derives the next check from the newest scheduled run, not a manual one', () => {
        const next = cleanupNextCheck(
            policy,
            [
                run({
                    id: '00000000-0000-4000-8000-000000000002',
                    trigger: 'manual',
                    startedAt: '2026-01-01T04:30:00.000Z',
                }),
                run({ startedAt: '2026-01-01T00:00:00.000Z' }),
            ],
            Date.parse('2026-01-01T05:00:00.000Z')
        )

        expect(next).toEqual({
            at: '2026-01-01T06:00:00.000Z',
            due: false,
        })
    })

    it('says the next pass is unknown before a scheduled run exists', () => {
        expect(
            cleanupNextCheck(
                policy,
                [run({ trigger: 'manual' })],
                Date.parse('2026-01-01T05:00:00.000Z')
            )
        ).toEqual({ at: null, due: false })
        expect(cleanupNextCheck({ ...policy, enabled: false }, [])).toBeNull()
    })

    it('keeps an unknown reason code visible', () => {
        expect(cleanupReason('below-threshold')).toContain('below')
        expect(cleanupReason('some-new-reason')).toBe('some-new-reason')
        expect(cleanupReason(null)).toBeNull()
    })

    it('says an enabled policy is runnable only with a trigger and a scope', () => {
        expect(cleanupPolicyIsRunnable(policy)).toBe(true)
        expect(
            cleanupPolicyIsRunnable({
                ...policy,
                diskThresholdPercent: null,
                minFreeBytes: null,
            })
        ).toBe(false)
        expect(cleanupPolicyIsRunnable({ ...policy, enabled: false })).toBe(
            false
        )
    })
})
