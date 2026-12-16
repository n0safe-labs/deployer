import { describe, expect, it } from 'vitest'

import { buildAttemptRecord } from './builds.repository'

const row = (
    metadata: Record<string, unknown> | null
): Parameters<typeof buildAttemptRecord>[0] =>
    ({
        id: '22222222-2222-4222-8222-222222222222',
        deploymentId: '44444444-4444-4444-8444-444444444444',
        serviceId: '11111111-1111-4111-8111-111111111111',
        projectId: '33333333-3333-4333-8333-333333333333',
        builder: 'dockerfile',
        builderRequested: 'dockerfile',
        builderReason: null,
        state: 'succeeded',
        executionMode: 'local',
        runnerName: null,
        sourceRef: 'main',
        image: 'deployer/api:1',
        imageDigest: 'sha256:abc',
        failureStage: null,
        failureExitCode: null,
        failureReason: null,
        failureLogTail: null,
        lastLogSeq: null,
        startedAt: new Date('2026-12-13T10:00:00.000Z'),
        completedAt: new Date('2026-12-13T10:01:00.000Z'),
        durationMs: 60_000,
        metadata,
        createdAt: new Date('2026-12-13T10:00:00.000Z'),
        updatedAt: new Date('2026-12-13T10:01:00.000Z'),
    }) as never

describe('buildAttemptRecord build limits', () => {
    it('reads the resolved build limits stored on the attempt metadata', () => {
        const record = buildAttemptRecord(
            row({
                buildLimits: {
                    timeoutMs: 120_000,
                    cpuCores: 2,
                    memoryMiB: 4096,
                },
            })
        )
        expect(record.buildLimits).toEqual({
            timeoutMs: 120_000,
            cpuCores: 2,
            memoryMiB: 4096,
        })
    })

    it('returns null when the attempt recorded no limits or malformed ones', () => {
        expect(buildAttemptRecord(row(null)).buildLimits).toBeNull()
        expect(
            buildAttemptRecord(row({ buildLimits: { timeoutMs: 'bad' } }))
                .buildLimits
        ).toBeNull()
    })
})
