import { describe, expect, it } from 'vitest'

import {
    CHECKLIST_ITEM_IDS,
    HEALTH_SWEEP_ITEM_IDS,
    onboardingContract,
    type ChecklistItemId,
} from '@deployer/bff-contracts/modules/onboarding'
import type { HealthSweepItemId } from '@deployer/bff-contracts/modules/onboarding'

import {
    checklistOf,
    eligibleForGuideOf,
    guidedViewOf,
    overallOf,
    sweepReportOf,
} from './onboarding.model'

import type {
    OnboardingFacts,
    ProbeOutcome,
    ProgressRecord,
} from './onboarding.ports'

const emptyFacts: OnboardingFacts = {
    project: null,
    deployedService: null,
    firstSuccessfulRelease: null,
    verifiedAttachedDomain: null,
    anyDomain: false,
    alertRule: null,
    backupScheduleOn: false,
    invitation: null,
    unverified: [],
}

const fullFacts: OnboardingFacts = {
    project: { id: 'project-1', name: 'First project' },
    deployedService: {
        serviceId: 'service-1',
        serviceName: 'Sample service',
        deploymentId: 'deployment-1',
    },
    firstSuccessfulRelease: { id: 'release-1', serviceId: 'service-1' },
    verifiedAttachedDomain: { id: 'domain-1', domain: 'app.example.com' },
    anyDomain: true,
    alertRule: { id: 'rule-1', name: 'Service down' },
    backupScheduleOn: true,
    invitation: { id: 'invite-1', email: 'teammate@example.com' },
    unverified: [],
}

function itemOf(facts: OnboardingFacts, id: ChecklistItemId) {
    return checklistOf(facts).find((item) => item.id === id)
}

describe('the zero-input state contract', () => {
    it('accepts the empty query the OpenAPI codec sends', async () => {
        const contract = onboardingContract.state as unknown as {
            readonly '~orpc': {
                readonly inputSchemas?: readonly {
                    readonly '~standard': {
                        readonly validate: (
                            input: unknown
                        ) => Promise<{ readonly issues?: unknown }>
                    }
                }[]
            }
        }
        const schema = contract['~orpc'].inputSchemas?.[0]
        expect(schema).toBeDefined()
        if (schema === undefined) {
            throw new Error('expected an input schema')
        }
        const result = await schema['~standard'].validate({})
        expect(result).not.toHaveProperty('issues')
    })
})

describe('checklist derivation', () => {
    it('satisfies every item from its persisted fact, with real evidence', () => {
        const items = checklistOf(fullFacts)
        expect(items.map((item) => item.id)).toEqual([...CHECKLIST_ITEM_IDS])
        for (const item of items) {
            expect(item.status).toBe('satisfied')
            expect(item.verifiable).toBe(true)
            expect(item.reason).toBeNull()
            expect(item.evidence?.ref).not.toBe('')
            expect(item.evidence?.href).not.toBeNull()
        }
        expect(itemOf(fullFacts, 'service_deployed')?.evidence).toMatchObject({
            kind: 'service',
            ref: 'service-1',
            href: '/services/service-1',
        })
        expect(
            itemOf(fullFacts, 'first_release_succeeded')?.evidence
        ).toMatchObject({
            kind: 'release',
            ref: 'release-1',
            href: '/releases/release-1',
        })
        expect(itemOf(fullFacts, 'backup_schedule_on')?.evidence).toMatchObject(
            {
                kind: 'backup_schedule',
                ref: 'default',
            }
        )
    })

    it('leaves every item pending, with a reason, when no fact proves it', () => {
        for (const item of checklistOf(emptyFacts)) {
            expect(item.status).toBe('pending')
            expect(item.verifiable).toBe(true)
            expect(item.evidence).toBeNull()
            expect(item.reason).not.toBeNull()
            expect(item.href).not.toBe('')
        }
    })

    it('answers unknown (never a guessed pending) when a source is unreadable', () => {
        const facts: OnboardingFacts = {
            ...emptyFacts,
            unverified: ['backup_schedule_on', 'domain_or_ingress_reachable'],
        }
        const backup = itemOf(facts, 'backup_schedule_on')
        expect(backup?.status).toBe('unknown')
        expect(backup?.verifiable).toBe(false)
        expect(backup?.reason).toContain('backup schedule')
        const domain = itemOf(facts, 'domain_or_ingress_reachable')
        expect(domain?.status).toBe('unknown')
        expect(domain?.verifiable).toBe(false)
    })

    it('keeps an unverified-but-unattached domain pending with the honest reason', () => {
        const facts: OnboardingFacts = { ...emptyFacts, anyDomain: true }
        const domain = itemOf(facts, 'domain_or_ingress_reachable')
        expect(domain?.status).toBe('pending')
        expect(domain?.reason).toContain('not proven')
    })
})

const record = (overrides: Partial<ProgressRecord> = {}): ProgressRecord => ({
    id: 'progress-1',
    organizationId: 'org-1',
    userId: 'user-1',
    status: 'in_progress',
    projectId: null,
    serviceId: null,
    environmentId: null,
    sampleTemplateRef: null,
    steps: [
        { id: 'create_project', status: 'pending', detail: null },
        { id: 'create_service_from_sample', status: 'pending', detail: null },
        { id: 'create_environment', status: 'pending', detail: null },
    ],
    lastError: null,
    completedAt: null,
    dismissedAt: null,
    rowVersion: 1,
    updatedAt: new Date('2026-12-13T10:00:00.000Z'),
    ...overrides,
})

describe('guided view and eligibility', () => {
    it('previews what each pending step will create before it runs', () => {
        const view = guidedViewOf(null)
        expect(view.status).toBe('not_started')
        expect(view.steps.map((step) => step.id)).toEqual([
            'create_project',
            'create_service_from_sample',
            'create_environment',
        ])
        expect(view.steps[0]?.detail).toContain('First project')
        expect(view.steps[1]?.detail).toContain('bundled sample template')
        expect(view.steps[2]?.detail).toContain('development')
    })

    it('names the resolved sample template in the service-step preview', () => {
        const view = guidedViewOf(
            record({ sampleTemplateRef: 'uptime-kuma@2.0.0' })
        )
        expect(view.steps[1]?.detail).toContain('uptime-kuma@2.0.0')
    })

    it('is eligible only with no projects and an open guide', () => {
        expect(eligibleForGuideOf(null, emptyFacts)).toBe(true)
        expect(eligibleForGuideOf(null, fullFacts)).toBe(false)
        expect(
            eligibleForGuideOf(record({ status: 'completed' }), emptyFacts)
        ).toBe(false)
        expect(
            eligibleForGuideOf(record({ status: 'dismissed' }), emptyFacts)
        ).toBe(false)
        expect(
            eligibleForGuideOf(record({ status: 'in_progress' }), emptyFacts)
        ).toBe(true)
    })
})

const outcomes = (
    overrides: Partial<Record<HealthSweepItemId, ProbeOutcome>> = {}
): Record<HealthSweepItemId, ProbeOutcome> => ({
    api_reachable_ready: { status: 'pass', evidence: 'ready' },
    database_reachable_migrated: { status: 'pass', evidence: 'SELECT 1' },
    ingress_dashboard: { status: 'pass', evidence: 'HTTP 200' },
    first_admin_sign_in: { status: 'pass', evidence: 'superAdmin exists' },
    background_workers_alive: { status: 'pass', evidence: 'fresh heartbeat' },
    ...overrides,
})

describe('health sweep aggregation', () => {
    const startedAt = new Date('2026-12-13T10:00:00.000Z')
    const finishedAt = new Date('2026-12-13T10:00:02.000Z')

    it('passes only when every probe passes, and orders items by probe', () => {
        const report = sweepReportOf({
            id: null,
            startedAt,
            finishedAt,
            outcomes: outcomes(),
            dashboardUrl: 'http://web.deployer.localhost',
        })
        expect(report.overall).toBe('pass')
        expect(report.items.map((item) => item.id)).toEqual([
            ...HEALTH_SWEEP_ITEM_IDS,
        ])
        expect(report.items[2]?.fix.command).toContain(
            'http://web.deployer.localhost'
        )
    })

    it('fails when any probe fails, even with an unknown present', () => {
        const report = sweepReportOf({
            id: null,
            startedAt,
            finishedAt,
            outcomes: outcomes({
                database_reachable_migrated: {
                    status: 'fail',
                    evidence: 'SELECT 1 failed',
                },
                ingress_dashboard: { status: 'unknown', evidence: null },
            }),
            dashboardUrl: null,
        })
        expect(report.overall).toBe('fail')
        expect(report.items[2]?.fix.command).toBe('deployer health')
    })

    it('is unknown when nothing fails but something could not be checked', () => {
        expect(
            overallOf([
                { status: 'pass' },
                { status: 'unknown' },
                { status: 'pass' },
            ])
        ).toBe('unknown')
        expect(overallOf([{ status: 'pass' }])).toBe('pass')
        expect(overallOf([{ status: 'fail' }, { status: 'unknown' }])).toBe(
            'fail'
        )
    })

    it('gives the first-admin fix the recovery command, never a credential', () => {
        const report = sweepReportOf({
            id: null,
            startedAt,
            finishedAt,
            outcomes: outcomes({
                first_admin_sign_in: { status: 'fail', evidence: 'none' },
            }),
            dashboardUrl: null,
        })
        const item = report.items.find(
            (candidate) => candidate.id === 'first_admin_sign_in'
        )
        expect(item?.fix.command).toContain('deployer authz recover')
    })
})
