import { describe, expect, it } from 'vitest'

import type {
    ReleaseComparison,
    ReleaseLogs,
    ReleaseScalePreview,
} from '@deployer/bff-contracts'

import {
    approvalProgressLabel,
    approvalVoteLabel,
    approvalVoteName,
    canApplyScalePreview,
    changeSentence,
    comparisonRows,
    deadLetterReasonWords,
    diagnosisCount,
    diagnosisEvidenceSource,
    DIAGNOSIS_SEVERITY,
    formatByteCount,
    ledgerInput,
    manifestIntegrityLabel,
    mergeReleaseLogLines,
    parseReplicaTarget,
    passportTimelineTone,
    percentLabel,
    projectLimit,
    projectSlotText,
    queueCountsWords,
    rangeWords,
    releaseFailure,
    releaseQueueJob,
    releaseRedeployable,
    releaseSourceFacts,
    releaseTitle,
    releaseWhere,
    scaleCapacityWord,
    shortCommit,
    signedDurationMs,
    sourceLabel,
    STAGE_STATE,
    splitLogBatch,
} from './models'

const base = {
    q: '',
    status: 'all',
    env: 'all',
    service: '',
    sort: null,
    offset: 0,
    limit: 20,
}

describe('ledgerInput', () => {
    it('leaves out everything that is a default', () => {
        expect(ledgerInput(base)).toEqual({
            sortBy: 'createdAt',
            sortDirection: 'desc',
            limit: 20,
            offset: 0,
        })
    })

    it('sends the filters that were set and only sortable columns', () => {
        expect(
            ledgerInput({
                ...base,
                q: ' api ',
                status: 'failed',
                env: 'production',
                service: 'abc',
                sort: { id: 'name', direction: 'asc' },
                offset: 40,
            })
        ).toEqual({
            sortBy: 'createdAt',
            sortDirection: 'asc',
            limit: 20,
            offset: 40,
            q: 'api',
            status: 'failed',
            environment: 'production',
            serviceId: 'abc',
        })
    })
})

describe('labels', () => {
    it('shortens a commit and words the source', () => {
        expect(shortCommit('abcdef1234')).toBe('abcdef1')
        expect(shortCommit(null)).toBeNull()
        expect(sourceLabel('main', 'abcdef1234')).toBe('main at abcdef1')
        expect(sourceLabel(null, null)).toBeNull()
    })

    it('titles a release by its service when it is known', () => {
        expect(
            releaseTitle({
                serviceName: 'api',
                name: 'run 1',
                environment: 'staging',
            })
        ).toBe('api in staging')
        expect(
            releaseTitle({
                serviceName: null,
                name: 'run 1',
                environment: 'staging',
            })
        ).toBe('run 1 in staging')
    })
})

describe('approval wording', () => {
    it('counts approvals against the number the gate needs', () => {
        expect(
            approvalProgressLabel({ approvals: 0, requiredApprovals: 2 })
        ).toBe('0 of 2 approvals')
        expect(
            approvalProgressLabel({ approvals: 1, requiredApprovals: 2 })
        ).toBe('1 of 2 approvals')
        expect(
            approvalProgressLabel({ approvals: 2, requiredApprovals: 2 })
        ).toBe('2 of 2 approvals')
        expect(
            approvalProgressLabel({ approvals: 1, requiredApprovals: 1 })
        ).toBe('1 approval')
    })

    it('words each decision', () => {
        expect(approvalVoteLabel('approved')).toBe('Approved')
        expect(approvalVoteLabel('rejected')).toBe('Rejected')
        expect(approvalVoteLabel('break_glass')).toBe('Break glass')
    })

    it('calls the viewer "You" and names everyone else when it can', () => {
        const vote = { userId: 'user-1', name: 'Ada' }
        expect(approvalVoteName(vote, 'user-1')).toBe('You')
        expect(approvalVoteName(vote, 'user-2')).toBe('Ada')
        expect(approvalVoteName({ userId: 'user-1', name: null }, null)).toBe(
            'Someone'
        )
    })
})

describe('insights wording', () => {
    it('says "no earlier data" instead of comparing with an unread window', () => {
        expect(changeSentence(5, null, '7d')).toBe(
            'No earlier data to compare with'
        )
        expect(changeSentence(5, 3, '7d')).toBe(
            '2 more than the previous 7 days'
        )
        expect(changeSentence(1, 3, '1d')).toBe(
            '2 fewer than the previous 24 hours'
        )
        expect(changeSentence(3, 3, '30d')).toBe('Same as the previous 30 days')
    })

    it('rounds a rate and leaves a missing one empty', () => {
        expect(percentLabel(92.6)).toBe('93%')
        expect(percentLabel(null)).toBeNull()
        expect(rangeWords('3d')).toBe('3 days')
        expect(rangeWords('90d')).toBe('90 days')
    })
})

describe('what a release row shows', () => {
    const gitRow = {
        source: 'github',
        branch: 'main',
        commit: 'abcdef1234567890',
        pullRequestNumber: 42,
        fileName: null,
        image: null,
        imageDigest: null,
    }

    it('describes a git release with its branch, PR and commit', () => {
        expect(releaseSourceFacts(gitRow)).toEqual({
            primary: 'main',
            secondary: '#42 · abcdef1',
            badge: 'GitHub',
        })
        expect(
            releaseSourceFacts({ ...gitRow, pullRequestNumber: null })
        ).toEqual({ primary: 'main', secondary: 'abcdef1', badge: 'GitHub' })
    })

    it('describes an uploaded bundle by its file, never by a commit', () => {
        expect(
            releaseSourceFacts({
                ...gitRow,
                source: 'upload',
                fileName: 'build.zip',
                branch: null,
                commit: null,
            })
        ).toEqual({
            primary: 'build.zip',
            secondary: 'Uploaded archive',
            badge: 'Upload',
        })
    })

    it('describes an image by its tag and digest', () => {
        expect(
            releaseSourceFacts({
                ...gitRow,
                source: 'custom',
                branch: null,
                commit: null,
                image: 'ghcr.io/acme/app:1.2.3',
                imageDigest: 'sha256:0123456789abcdef',
            })
        ).toEqual({
            primary: 'app:1.2.3',
            secondary: 'sha256:0123456789ab',
            badge: 'Image',
        })
        expect(
            releaseSourceFacts({
                ...gitRow,
                source: 'custom',
                branch: null,
                commit: null,
                image: 'nginx:alpine',
                imageDigest: null,
            })
        ).toEqual({ primary: 'nginx:alpine', secondary: null, badge: 'Image' })
    })

    it('only names a host for a live release', () => {
        expect(
            releaseWhere({
                status: 'success',
                domainUrl: 'https://agent.example.com/x',
            })
        ).toBe('agent.example.com')
        expect(
            releaseWhere({
                status: 'failed',
                domainUrl: 'https://agent.example.com',
            })
        ).toBeNull()
        expect(releaseWhere({ status: 'success', domainUrl: null })).toBeNull()
    })

    it('surfaces the reason only for a release that did not succeed', () => {
        expect(releaseFailure({ status: 'failed', summary: 'boom' })).toBe(
            'boom'
        )
        expect(releaseFailure({ status: 'cancelled', summary: ' ' })).toBeNull()
        expect(
            releaseFailure({ status: 'success', summary: 'boom' })
        ).toBeNull()
    })
})

describe('queue visibility', () => {
    it('finds the live job for a release, not a settled one', () => {
        const jobs = [
            {
                id: 'old',
                releaseId: 'release-1',
                status: 'succeeded',
                attempts: 1,
                maxAttempts: 3,
            },
            {
                id: 'live',
                releaseId: 'release-1',
                status: 'running',
                attempts: 1,
                maxAttempts: 3,
            },
            {
                id: 'other',
                releaseId: 'release-2',
                status: 'queued',
                attempts: 1,
                maxAttempts: 3,
            },
            {
                id: 'unowned',
                releaseId: null,
                status: 'queued',
                attempts: 1,
                maxAttempts: 3,
            },
        ]

        expect(releaseQueueJob(jobs, 'release-1')?.id).toBe('live')
        expect(releaseQueueJob(jobs, 'release-2')?.id).toBe('other')
        expect(releaseQueueJob(jobs, 'release-3')).toBeNull()
        expect(releaseQueueJob(jobs, '')).toBeNull()
    })

    it('reads the per-project limit, including when it is not reported', () => {
        expect(projectLimit({ slots: { perProject: 3 } })).toBe(3)
        expect(projectLimit({ slots: { perProject: null } })).toBeNull()
    })

    it('words the project slots with or without a limit', () => {
        expect(projectSlotText(2, 1, 3)).toBe('2 of 3 running · 1 waiting')
        expect(projectSlotText(2, 1, null)).toBe('2 running · 1 waiting')
    })

    it('words queue counts with a dash when a count was not read', () => {
        expect(queueCountsWords({ waiting: 2, running: 3, blocked: 0 })).toBe(
            '2 waiting, 3 running, 0 blocked.'
        )
        expect(
            queueCountsWords({ waiting: null, running: null, blocked: null })
        ).toBe('— waiting, — running, — blocked.')
    })

    it('words every dead-letter reason', () => {
        expect(deadLetterReasonWords('max_attempts_exceeded')).toBe(
            'Retries exhausted'
        )
        expect(deadLetterReasonWords('non_retryable_error')).toBe(
            'Not retryable'
        )
        expect(deadLetterReasonWords('manual_dead_letter')).toBe(
            'Moved by hand'
        )
        expect(deadLetterReasonWords('expired')).toBe('Expired')
        expect(deadLetterReasonWords('poison_payload')).toBe('Poison payload')
    })

    it('offers redeploy only for a settled success', () => {
        expect(
            releaseRedeployable({ status: 'success', inFlight: false })
        ).toBe(true)
        expect(releaseRedeployable({ status: 'success', inFlight: true })).toBe(
            false
        )
        expect(releaseRedeployable({ status: 'failed', inFlight: false })).toBe(
            false
        )
        expect(releaseRedeployable({ status: 'queued', inFlight: true })).toBe(
            false
        )
    })
})

describe('diagnosis labels', () => {
    it('reads severity as a word and a tone, not colour alone', () => {
        expect(DIAGNOSIS_SEVERITY.blocker).toEqual({
            tone: 'fault',
            word: 'Blocker',
        })
        expect(DIAGNOSIS_SEVERITY.warning.word).toBe('Warning')
        expect(DIAGNOSIS_SEVERITY.info.word).toBe('Info')
    })

    it('names where an evidence snippet came from', () => {
        expect(
            diagnosisEvidenceSource({
                source: 'error',
                phase: null,
                step: null,
                level: 'error',
            })
        ).toBe('Deployment error')
        expect(
            diagnosisEvidenceSource({
                source: 'log',
                phase: 'deploying',
                step: 'readiness_gate',
                level: 'error',
            })
        ).toBe('Log · deploying · readiness_gate')
        expect(
            diagnosisEvidenceSource({
                source: 'health',
                phase: null,
                step: 'health_probe',
                level: null,
            })
        ).toBe('Health record · health_probe')
        expect(
            diagnosisEvidenceSource({
                source: 'metadata',
                phase: null,
                step: null,
                level: null,
            })
        ).toBe('Recorded metadata')
    })

    it('does not present no-match as a cause count', () => {
        expect(diagnosisCount([])).toBe('No specific pattern')
        expect(diagnosisCount([{}])).toBe('1 finding')
        expect(diagnosisCount([{}, {}])).toBe('2 findings')
    })
})

describe('mergeReleaseLogLines', () => {
    const line = (
        id: string,
        at: string,
        text = id
    ): ReleaseLogs['lines'][number] => ({
        id,
        at,
        level: 'info',
        phase: 'deploying',
        step: null,
        text,
    })

    it('keeps a re-delivered line once, with the incoming text', () => {
        const merged = mergeReleaseLogLines(
            [line('a', '2026-01-01T00:00:01.000Z', 'building')],
            [line('a', '2026-01-01T00:00:01.000Z', 'built')]
        )

        expect(merged).toHaveLength(1)
        expect(merged[0]?.text).toBe('built')
    })

    it('orders a reconnect replay by time and caps the window', () => {
        const merged = mergeReleaseLogLines(
            [
                line('b', '2026-01-01T00:00:02.000Z'),
                line('c', '2026-01-01T00:00:03.000Z'),
            ],
            [
                line('a', '2026-01-01T00:00:01.000Z'),
                line('d', '2026-01-01T00:00:04.000Z'),
            ],
            3
        )

        expect(merged.map((entry) => entry.id)).toEqual(['b', 'c', 'd'])
    })
})

describe('splitLogBatch', () => {
    const batch = {
        id: 'log-7',
        at: '2026-01-01T00:00:01.000Z',
        level: 'info' as const,
        phase: 'building',
        step: null,
        text: 'npm ci\ncompiling\ndone\n',
    }

    it('turns one batched row into one row per visual line', () => {
        const rows = splitLogBatch(batch)

        expect(rows).toEqual([
            {
                id: 'log-7:0',
                at: '2026-01-01T00:00:01.000Z',
                level: 'info',
                phase: 'building',
                step: null,
                text: 'npm ci',
            },
            {
                id: 'log-7:1',
                at: '2026-01-01T00:00:01.000Z',
                level: 'info',
                phase: 'building',
                step: null,
                text: 'compiling',
            },
            {
                id: 'log-7:2',
                at: '2026-01-01T00:00:01.000Z',
                level: 'info',
                phase: 'building',
                step: null,
                text: 'done',
            },
        ])
    })

    it('keeps a blank line inside a batch and identifies a single line', () => {
        expect(splitLogBatch({ id: 'a', text: 'one\n\ntwo' })).toEqual([
            { id: 'a:0', text: 'one' },
            { id: 'a:1', text: '' },
            { id: 'a:2', text: 'two' },
        ])
        expect(splitLogBatch({ id: 'b', text: 'only' })).toEqual([
            { id: 'b:0', text: 'only' },
        ])
    })

    it('normalises CRLF batching', () => {
        expect(
            splitLogBatch({ id: 'c', text: 'first\r\nsecond' }).map(
                (row) => row.text
            )
        ).toEqual(['first', 'second'])
    })
})

describe('passport wording', () => {
    it('maps each timeline verdict to a status tone, leaving warnings idle', () => {
        expect(passportTimelineTone('success')).toBe('live')
        expect(passportTimelineTone('warning')).toBe('idle')
        expect(passportTimelineTone('error')).toBe('fault')
        expect(passportTimelineTone('info')).toBe('idle')
    })

    it('words every manifest integrity state and never calls a refusal verified', () => {
        expect(manifestIntegrityLabel('verified')).toEqual({
            word: 'Verified',
            tone: 'live',
        })
        expect(manifestIntegrityLabel('missing')).toEqual({
            word: 'Missing',
            tone: 'fault',
        })
        expect(manifestIntegrityLabel('tampered')).toEqual({
            word: 'Tampered',
            tone: 'fault',
        })
        expect(manifestIntegrityLabel('foreign')).toEqual({
            word: 'Foreign',
            tone: 'fault',
        })
    })

    describe('comparisonRows', () => {
        const changed: ReleaseComparison = {
            previousReleaseId: 'previous',
            previousCreatedAt: '2026-12-01T00:00:00.000Z',
            commit: null,
            branch: { from: 'main', to: 'release/2', changed: true },
            image: { from: 'api:1', to: 'api:2', changed: true },
            planHash: { from: 'plan-1', to: 'plan-2', changed: true },
            environment: {
                added: ['NEW_FLAG'],
                removed: ['OLD_FLAG'],
                changed: ['DATABASE_URL'],
            },
        }

        it('states every changed fact and each environment category', () => {
            const rows = comparisonRows(changed)

            expect(rows.map((row) => row.label)).toEqual([
                'Image',
                'Plan hash',
                'Branch',
                'Added',
                'Removed',
                'Changed',
            ])
            expect(rows[0]?.value).toBe('api:1 → api:2')
            expect(rows[1]?.value).toBe('plan-1 → plan-2')
            expect(rows[2]?.value).toBe('main → release/2')
            expect(rows[3]).toMatchObject({
                value: 'NEW_FLAG',
                keys: ['NEW_FLAG'],
                tone: 'live',
            })
            expect(rows[4]).toMatchObject({
                value: 'OLD_FLAG',
                keys: ['OLD_FLAG'],
                tone: 'fault',
            })
            expect(rows[5]).toMatchObject({
                value: 'DATABASE_URL',
                keys: ['DATABASE_URL'],
                tone: 'motion',
            })
        })

        it('says "Unchanged" instead of inventing a diff, and omits empty env rows', () => {
            const rows = comparisonRows({
                ...changed,
                branch: { from: 'main', to: 'main', changed: false },
                image: { from: 'api:1', to: 'api:1', changed: false },
                planHash: { from: 'plan-1', to: 'plan-1', changed: false },
                environment: { added: [], removed: [], changed: [] },
            })

            expect(rows.map((row) => row.label)).toEqual([
                'Image',
                'Plan hash',
                'Branch',
            ])
            expect(rows[0]?.value).toBe('Unchanged')
            expect(rows[1]?.value).toBe('Unchanged')
            expect(rows[2]?.value).toBe('main')
        })
    })
})

describe('node-step timeline wording', () => {
    it('words each stage state, with only a recorded stage live', () => {
        expect(STAGE_STATE.recorded).toEqual({
            word: 'Recorded',
            tone: 'live',
        })
        expect(STAGE_STATE.not_recorded).toEqual({
            word: 'Not recorded',
            tone: 'idle',
        })
        expect(STAGE_STATE.skipped).toEqual({
            word: 'Not applicable',
            tone: 'idle',
        })
    })

    it('signs a delta without locale or rounding surprises', () => {
        expect(signedDurationMs(0)).toBe('+0 ms')
        expect(signedDurationMs(420)).toBe('+420 ms')
        expect(signedDurationMs(-400)).toBe('−400 ms')
        expect(signedDurationMs(4200)).toBe('+4.2 s')
        expect(signedDurationMs(42_000)).toBe('+42 s')
        expect(signedDurationMs(80_000)).toBe('+1m 20s')
        expect(signedDurationMs(-80_000)).toBe('−1m 20s')
        expect(signedDurationMs(7_200_000)).toBe('+2h 00m')
        expect(signedDurationMs(90_000_000)).toBe('+1d 1h')
    })
})

describe('scale wording (D01 Feature 2)', () => {
    const preview = (
        overrides: Partial<ReleaseScalePreview> = {}
    ): ReleaseScalePreview => ({
        serviceId: '11111111-1111-4111-8111-111111111111',
        serviceName: 'api',
        currentReplicas: 2,
        currentReplicasReason: null,
        targetReplicas: 5,
        environment: 'production',
        environmentMinReplicas: 1,
        environmentMaxReplicas: 10,
        environmentBoundsReason: null,
        autoscalingMinReplicas: null,
        autoscalingCeiling: 20,
        autoscalingReason: null,
        quotaLimitReplicas: 50,
        quotaAllowed: true,
        quotaReason: null,
        capacity: {
            status: 'known',
            fits: true,
            reason: 'Projected replicas fit the eligible nodes.',
            eligibleNodeCount: 3,
            totalCpuNanoCpus: 4_000_000_000,
            projectedCpuNanoCpus: 1_000_000_000,
            totalMemoryBytes: 8_589_934_592,
            projectedMemoryBytes: 2_147_483_648,
        },
        scaleToZeroAllowed: false,
        scaleToZeroSource: 'none',
        scaleToZeroReason: 'No scale-to-zero declaration is configured.',
        allowed: true,
        refusalCode: null,
        refusalReason: null,
        ...overrides,
    })

    it('parses only the counts the procedures accept', () => {
        expect(parseReplicaTarget('3')).toBe(3)
        expect(parseReplicaTarget(' 0 ')).toBe(0)
        expect(parseReplicaTarget('100')).toBe(100)
        expect(parseReplicaTarget('')).toBeNull()
        expect(parseReplicaTarget('101')).toBeNull()
        expect(parseReplicaTarget('-1')).toBeNull()
        expect(parseReplicaTarget('2.5')).toBeNull()
        expect(parseReplicaTarget('three')).toBeNull()
    })

    it('applies only a preview that allowed the exact count in the box', () => {
        expect(canApplyScalePreview(preview(), 5)).toBe(true)
        expect(canApplyScalePreview(preview(), 4)).toBe(false)
        expect(canApplyScalePreview(preview(), null)).toBe(false)
        expect(canApplyScalePreview(null, 5)).toBe(false)
        expect(
            canApplyScalePreview(
                preview({ allowed: false, targetReplicas: 0 }),
                0
            )
        ).toBe(false)
    })

    it('words capacity without upgrading the unknown', () => {
        expect(scaleCapacityWord(preview().capacity)).toBe('Known — fits')
        expect(
            scaleCapacityWord({
                ...preview().capacity,
                fits: false,
            })
        ).toBe('Known — does not fit')
        expect(
            scaleCapacityWord({
                ...preview().capacity,
                status: 'unknown',
                fits: null,
            })
        ).toBe('Unknown — not measured')
    })

    it('formats bytes and leaves the unreported null', () => {
        expect(formatByteCount(null)).toBeNull()
        expect(formatByteCount(512)).toBe('512 B')
        expect(formatByteCount(1_572_864)).toBe('1.5 MiB')
        expect(formatByteCount(8_589_934_592)).toBe('8.0 GiB')
    })
})
