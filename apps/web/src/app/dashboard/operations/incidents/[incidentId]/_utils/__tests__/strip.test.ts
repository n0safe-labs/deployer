import { describe, expect, it } from 'vitest'

import type { IncidentDetailView } from '@deployer/bff-contracts'

import {
    auditTrailPath,
    causalRunId,
    groupByHour,
    incidentDurationMs,
    postmortemDocuments,
    splitAtWindow,
} from '../strip'

const HOUR = 3_600_000

const detail: IncidentDetailView = {
    incident: {
        id: 'service:11111111-1111-1111-1111-111111111111@1763000000000',
        key: 'service:11111111-1111-1111-1111-111111111111',
        resourceType: 'service',
        resourceId: '11111111-1111-1111-1111-111111111111',
        serviceId: '11111111-1111-1111-1111-111111111111',
        projectId: null,
        severity: 'blocking',
        state: 'resolved',
        title: 'Deployment failed — api',
        openedAt: new Date(1763000000000).toISOString(),
        closedAt: new Date(1763003600000).toISOString(),
        ownerId: null,
        acknowledgedAt: null,
        noteCount: 1,
        channelCount: 2,
        notifyCount: 3,
    },
    timeline: [
        {
            at: new Date(1763000000000).toISOString(),
            kind: 'alert',
            title: 'Deployment failed — api',
            detail: '2 notification channels',
            href: null,
            tone: 'blocking',
        },
        {
            at: new Date(1763000060000).toISOString(),
            kind: 'deploy',
            title: 'production deploy failed',
            detail: 'container exited 1',
            href: '/dashboard/deployments?deploymentId=run-0',
            tone: 'blocking',
            runId: 'run-0',
        },
        {
            at: new Date(1763001800000).toISOString(),
            kind: 'note',
            title: 'Note',
            detail: 'Restarted the replica',
            href: null,
            tone: 'muted',
        },
        {
            at: new Date(1763003600000).toISOString(),
            kind: 'recovery',
            title: 'Run succeeded — serving not verified',
            detail: 'No passing health probe is recorded.',
            href: '/dashboard/deployments?deploymentId=run-1',
            tone: 'action',
            runId: 'run-1',
        },
    ],
    deliveries: [],
    verification: null,
    sections: [],
    generatedAt: new Date(1763003600000).toISOString(),
}

describe('splitAtWindow', () => {
    it('keeps the last hour measured from the newest entry', () => {
        const at = (offset: number) => ({
            at: new Date(1763000000000 - offset).toISOString(),
        })
        const entries = [at(0), at(2 * HOUR), at(3 * HOUR)]
        const { recent, older } = splitAtWindow(entries, HOUR)
        expect(recent).toHaveLength(1)
        expect(older).toHaveLength(2)
    })

    it('keeps an entry with no parseable time visible', () => {
        const entries = [{ at: 'not-a-date' }]
        expect(splitAtWindow(entries, HOUR)).toEqual({
            recent: entries,
            older: [],
        })
    })
})

describe('groupByHour', () => {
    it('folds entries in the same clock hour into one group', () => {
        const groups = groupByHour([
            { at: new Date(1763000000000).toISOString() },
            { at: new Date(1763000000000 - 10 * 60_000).toISOString() },
            { at: new Date(1763000000000 - 2 * HOUR).toISOString() },
        ])
        expect(groups.map((group) => group.entries.length)).toEqual([2, 1])
    })
})

describe('causalRunId', () => {
    it('names the first blocking deploy, not the successful close', () => {
        expect(causalRunId(detail.timeline)).toBe('run-0')
    })

    it('ignores a muted deploy and entries without a run', () => {
        expect(
            causalRunId(
                detail.timeline.map((entry) =>
                    entry.kind === 'deploy'
                        ? { ...entry, tone: 'muted' as const }
                        : entry
                )
            )
        ).toBeNull()
    })
})

describe('incidentDurationMs', () => {
    it('measures open to close', () => {
        expect(incidentDurationMs(detail.incident)).toBe(3_600_000)
    })

    it('is null while open, so the header never invents an end', () => {
        expect(
            incidentDurationMs({ ...detail.incident, closedAt: null })
        ).toBeNull()
    })
})

describe('auditTrailPath', () => {
    it('encodes the incident id as the audit target filter', () => {
        expect(auditTrailPath(detail.incident.id)).toBe(
            `/dashboard/operations/audit?targetId=${encodeURIComponent(detail.incident.id)}`
        )
    })
})

describe('postmortemDocuments', () => {
    const generated = new Date(1763100000000)

    it('writes one CSV row per timeline entry and names the incident', () => {
        const documents = postmortemDocuments(detail, generated)
        expect(documents.rows).toBe(detail.timeline.length)
        const lines = documents.csv.split('\n')
        expect(lines[0]).toContain('# product: deployer')
        const data = lines.filter((line) => !line.startsWith('#'))
        expect(data[0]).toBe('at,kind,title,detail,href,runId,tone')
        expect(data.slice(1)).toHaveLength(detail.timeline.length)
        expect(documents.csv).toContain(`incident=${detail.incident.id}`)
        expect(documents.csvFilename).toContain(
            new Date(1763100000000).toISOString().slice(0, 10)
        )
    })

    it('carries the header, every entry and the delivery section', () => {
        const documents = postmortemDocuments(detail, generated)
        expect(documents.markdown).toContain(`# ${detail.incident.title}`)
        expect(documents.markdown).toContain(
            `- Incident: ${detail.incident.id}`
        )
        for (const entry of detail.timeline) {
            expect(documents.markdown).toContain(entry.title)
        }
        expect(documents.markdown).toContain('## Delivery attempts')
        expect(documents.markdown).toContain('## Record')
        expect(documents.markdown).toContain(
            auditTrailPath(detail.incident.id)
        )
        expect(documents.markdownFilename).toContain('incident-postmortem')
    })

    it('states the duration and an unverified recovery without claiming success', () => {
        const documents = postmortemDocuments(detail, generated)
        expect(documents.markdown).toContain('- Duration: 1h 0m')
        expect(documents.markdown).toContain(
            '- Recovery: not verified — no health probe recorded'
        )
    })
})
