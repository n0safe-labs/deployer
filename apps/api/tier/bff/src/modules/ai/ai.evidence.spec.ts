import { describe, expect, it } from 'vitest'

import type {
    InboxIncidentDetail,
    ReleaseDetail,
} from '@deployer/bff-contracts'

import {
    incidentEvidence,
    logExcerptEvidence,
    releaseEvidence,
    sanitizeQuestion,
} from './ai.evidence'

function incident(): InboxIncidentDetail {
    return {
        incident: {
            id: 'service:11111111-1111-4111-8111-111111111111@1700000000000',
            key: 'service:11111111-1111-4111-8111-111111111111',
            resourceType: 'service',
            resourceId: '11111111-1111-4111-8111-111111111111',
            serviceId: '11111111-1111-4111-8111-111111111111',
            severity: 'blocking',
            state: 'open',
            title: 'Web is down (token=abcd1234efgh)',
            openedAt: '2026-12-13T09:00:00.000Z',
            closedAt: null,
            ownerId: null,
            acknowledgedAt: null,
            noteCount: 0,
            channelCount: 2,
            notifyCount: 3,
        },
        timeline: [
            {
                at: '2026-12-13T09:00:00.000Z',
                kind: 'deploy',
                title: 'Deploy failed',
                detail: 'password=hunter2-but-long',
                to: '/releases/run/1',
                tone: 'blocking',
            },
        ],
        deliveries: [
            {
                id: 'd1',
                channelId: 'c1',
                channelName: 'Email',
                status: 'failed',
                statusCode: 500,
                error: 'smtp refused',
                createdAt: '2026-12-13T09:01:00.000Z',
            },
        ],
        verification: {
            checkedAt: '2026-12-13T09:02:00.000Z',
            verified: false,
            replicas: null,
            url: null,
            reason: 'no observed recovery',
        },
        postmortem: null,
        notChecked: ['rollbacks'],
        generatedAt: '2026-12-13T09:03:00.000Z',
    }
}

describe('incident evidence', () => {
    it('labels the header and carries notChecked honestly', () => {
        const draft = incidentEvidence(incident())
        const header = draft.evidence[0]
        expect(header?.label).toBe('Incident header')
        expect(header?.source).toBe('inbox')
        expect(header?.text).toContain('Blocks not checked: rollbacks')
        const all = draft.evidence.map((entry) => entry.text).join('\n')
        expect(all).toContain('Replicas: unknown')
    })

    it('redacts secrets in titles, timeline details and keeps the count', () => {
        const draft = incidentEvidence(incident())
        const text = draft.evidence.map((block) => block.text).join('\n')
        expect(text).not.toContain('abcd1234efgh')
        expect(text).not.toContain('hunter2-but-long')
        expect(draft.redactionCount).toBeGreaterThanOrEqual(2)
    })
})

describe('release evidence', () => {
    it('omits an unread diagnosis instead of pretending there were no findings', () => {
        const detail = {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'web-42',
            serviceId: '11111111-1111-4111-8111-111111111111',
            serviceName: 'Web',
            projectId: null,
            projectName: null,
            environment: 'production',
            status: 'failed',
            source: 'github',
            branch: 'main',
            commit: 'abcdef1',
            pullRequestNumber: null,
            fileName: null,
            image: null,
            imageDigest: null,
            domainUrl: null,
            accessUrl: null,
            triggeredBy: 'user-1',
            createdAt: '2026-12-13T09:00:00.000Z',
            finishedAt: '2026-12-13T09:05:00.000Z',
            durationMs: 300_000,
            progressPercent: null,
            summary: null,
            inFlight: false,
            canCancel: false,
            canRetry: true,
            repositoryUrl: null,
            healthCheckUrl: null,
            errorMessage: 'container exited 137',
            etaSeconds: null,
            containerId: null,
            phases: [],
            approval: null,
            canary: null,
            rollbackTargets: [],
            rollbacks: [],
            verification: null,
            securityScan: null,
            autoRollback: null,
            comparison: null,
            notChecked: [],
            generatedAt: '2026-12-13T09:06:00.000Z',
        } as unknown as ReleaseDetail

        const withDiagnosis = releaseEvidence(detail, {
            releaseId: detail.id,
            status: 'failed',
            findings: [
                {
                    code: 'oom_killed',
                    title: 'Container was killed',
                    severity: 'blocker',
                    cause: 'The kernel killed the process, usually for memory.',
                    evidence: [
                        {
                            source: 'log',
                            level: 'error',
                            phase: null,
                            step: null,
                            stage: null,
                            text: 'token=abcd1234efgh',
                            at: '2026-12-13T09:04:00.000Z',
                        },
                    ],
                    nextActions: ['Raise the memory limit', 'Check the leak'],
                },
            ],
            note: null,
            scannedLines: 200,
            logsTruncated: false,
            generatedAt: '2026-12-13T09:06:00.000Z',
        })

        const labels = withDiagnosis.evidence.map((block) => block.label)
        expect(labels).toContain('Release header')
        expect(labels).toContain('Release error')
        expect(labels).toContain('Deterministic diagnosis')
        const text = withDiagnosis.evidence
            .map((block) => block.text)
            .join('\n')
        expect(text).toContain('oom_killed')
        expect(text).not.toContain('abcd1234efgh')

        const withoutDiagnosis = releaseEvidence(detail, null)
        expect(
            withoutDiagnosis.evidence.some(
                (block) => block.label === 'Deterministic diagnosis'
            )
        ).toBe(false)
    })
})

describe('operator-supplied excerpts', () => {
    it('bounds the lines, redacts, and records both facts', () => {
        const lines = Array.from({ length: 250 }, (_, index) =>
            index === 249 ? 'sk-abcdefgh1234567890' : `line ${String(index)}`
        )
        const draft = logExcerptEvidence(lines.join('\n'))
        expect(draft.truncated).toBe(true)
        expect(draft.evidence[0]?.text.split('\n')).toHaveLength(200)
        expect(draft.evidence[0]?.text).not.toContain('sk-abcdefgh1234567890')
        expect(draft.redactionCount).toBe(1)
    })

    it('redacts and hashes the question', () => {
        const sanitized = sanitizeQuestion('why did token=abcd1234efgh fail?')
        expect(sanitized.question).not.toContain('abcd1234efgh')
        expect(sanitized.questionHash).toMatch(/^[0-9a-f]{64}$/)
        expect(sanitized.redactionCount).toBe(1)
        expect(sanitizeQuestion(undefined)).toEqual({
            question: null,
            questionHash: null,
            redactionCount: 0,
        })
    })
})
