import { describe, expect, it } from 'vitest'

import type {
    ChecklistItem,
    GuidedFirstProjectView,
    HealthSweepItem,
    HealthSweepReport,
    OnboardingState,
} from '@deployer/bff-contracts/modules/onboarding'

import {
    checklistItemView,
    checklistSummary,
    guideStatusWord,
    guidedCreatedIds,
    guidedStepView,
    healthItemView,
    isGuideVisible,
    nextGuidedStepId,
    sweepOverallView,
    sweepSummary,
} from './model'

function checklistItem(overrides: Partial<ChecklistItem>): ChecklistItem {
    return {
        id: 'project_exists',
        title: 'Create a project',
        description: 'A project groups your services.',
        status: 'pending',
        verifiable: true,
        evidence: null,
        href: '/groups',
        reason: null,
        ...overrides,
    }
}

function guided(
    overrides: Partial<GuidedFirstProjectView>
): GuidedFirstProjectView {
    return {
        status: 'in_progress',
        projectId: null,
        serviceId: null,
        environmentId: null,
        sampleTemplateRef: null,
        steps: [],
        lastError: null,
        completedAt: null,
        ...overrides,
    }
}

function sweepItem(overrides: Partial<HealthSweepItem>): HealthSweepItem {
    return {
        id: 'api_reachable_ready',
        title: 'API reachable and ready',
        status: 'pass',
        evidence: null,
        fix: { label: '', href: null, command: null },
        ...overrides,
    }
}

function sweepReport(overrides: Partial<HealthSweepReport>): HealthSweepReport {
    return {
        id: 'sweep-1',
        startedAt: '2026-12-13T10:00:00.000Z',
        finishedAt: '2026-12-13T10:00:05.000Z',
        overall: 'pass',
        items: [],
        ...overrides,
    }
}

const baseState: OnboardingState = {
    checklist: [],
    guided: guided({}),
    healthSweep: null,
    eligibleForGuide: false,
    guideCompleted: false,
}

describe('isGuideVisible', () => {
    it('shows only for an eligible operator who has not completed the guide', () => {
        expect(
            isGuideVisible({ eligibleForGuide: true, guideCompleted: false })
        ).toBe(true)
    })

    it('hides for an operator the server does not deem eligible', () => {
        expect(
            isGuideVisible({ eligibleForGuide: false, guideCompleted: false })
        ).toBe(false)
    })

    it('hides once the guide is completed', () => {
        expect(
            isGuideVisible({ eligibleForGuide: true, guideCompleted: true })
        ).toBe(false)
    })

    it('hides while the state has not answered', () => {
        expect(isGuideVisible(null)).toBe(false)
        expect(isGuideVisible(undefined)).toBe(false)
        expect(isGuideVisible(baseState)).toBe(false)
    })
})

describe('checklistItemView', () => {
    it('reads a satisfied item as done with its evidence', () => {
        const view = checklistItemView(
            checklistItem({
                status: 'satisfied',
                evidence: {
                    kind: 'project',
                    ref: 'project-1',
                    label: 'Project “storefront”',
                    href: '/groups/storefront',
                },
            })
        )
        expect(view).toMatchObject({
            tone: 'live',
            word: 'Done',
            evidenceLabel: 'Project “storefront”',
            evidenceRef: 'project-1',
            evidenceHref: '/groups/storefront',
            cannotVerify: null,
        })
    })

    it('reads a pending verifiable item as to do, with no cannot-verify line', () => {
        const view = checklistItemView(checklistItem({ status: 'pending' }))
        expect(view).toMatchObject({
            tone: 'idle',
            word: 'To do',
            evidenceLabel: null,
            cannotVerify: null,
        })
    })

    it('says the platform cannot verify an unknown item, with the server reason', () => {
        const view = checklistItemView(
            checklistItem({
                status: 'unknown',
                verifiable: false,
                reason: 'No probe covers backup schedules yet.',
            })
        )
        expect(view).toMatchObject({
            tone: 'idle',
            word: 'Not checked',
            cannotVerify: 'No probe covers backup schedules yet.',
        })
    })

    it('falls back to a plain cannot-verify sentence when no reason was given', () => {
        const view = checklistItemView(
            checklistItem({ status: 'unknown', verifiable: true })
        )
        expect(view.cannotVerify).toBe('The platform cannot verify this yet.')
    })

    it('flags an unverifiable pending item even before it is unknown', () => {
        const view = checklistItemView(
            checklistItem({ status: 'pending', verifiable: false })
        )
        expect(view.word).toBe('To do')
        expect(view.cannotVerify).toBe('The platform cannot verify this yet.')
    })
})

describe('checklistSummary', () => {
    it('counts satisfied items only', () => {
        expect(
            checklistSummary([
                checklistItem({ status: 'satisfied' }),
                checklistItem({ id: 'member_invited', status: 'pending' }),
                checklistItem({ id: 'backup_schedule_on', status: 'unknown' }),
            ])
        ).toBe('1 of 3 done')
    })
})

describe('guided steps', () => {
    const step = (
        id: GuidedFirstProjectView['steps'][number]['id'],
        status: GuidedFirstProjectView['steps'][number]['status']
    ) =>
        ({
            id,
            title: id,
            description: '',
            status,
            detail: null,
        }) as const

    it('names every step status', () => {
        expect(guidedStepView(step('create_project', 'completed'))).toEqual({
            tone: 'live',
            word: 'Done',
        })
        expect(guidedStepView(step('create_project', 'running'))).toEqual({
            tone: 'motion',
            word: 'Running',
        })
        expect(guidedStepView(step('create_project', 'failed'))).toEqual({
            tone: 'fault',
            word: 'Failed',
        })
        expect(guidedStepView(step('create_project', 'pending'))).toEqual({
            tone: 'idle',
            word: 'To do',
        })
        expect(guidedStepView(step('create_project', 'skipped'))).toEqual({
            tone: 'idle',
            word: 'Skipped',
        })
    })

    it('offers the first pending or failed step as next', () => {
        const view = guided({
            steps: [
                step('create_project', 'completed'),
                step('create_service_from_sample', 'pending'),
                step('create_environment', 'pending'),
            ],
        })
        expect(nextGuidedStepId(view)).toBe('create_service_from_sample')
    })

    it('retries a failed step instead of advancing past it', () => {
        const view = guided({
            steps: [
                step('create_project', 'failed'),
                step('create_service_from_sample', 'pending'),
            ],
        })
        expect(nextGuidedStepId(view)).toBe('create_project')
    })

    it('never offers a running step as runnable', () => {
        const view = guided({
            steps: [
                step('create_project', 'running'),
                step('create_service_from_sample', 'pending'),
            ],
        })
        expect(nextGuidedStepId(view)).toBe('create_service_from_sample')
    })

    it('has no next step when every step is complete', () => {
        const view = guided({
            steps: [
                step('create_project', 'completed'),
                step('create_service_from_sample', 'completed'),
                step('create_environment', 'completed'),
            ],
        })
        expect(nextGuidedStepId(view)).toBeNull()
    })

    it('names the guide status', () => {
        expect(guideStatusWord('not_started')).toBe('Not started')
        expect(guideStatusWord('in_progress')).toBe('In progress')
        expect(guideStatusWord('completed')).toBe('Completed')
        expect(guideStatusWord('dismissed')).toBe('Dismissed')
    })

    it('lists only completed steps that actually created something', () => {
        const view = guided({
            projectId: 'project-1',
            serviceId: 'service-1',
            environmentId: null,
            steps: [
                step('create_project', 'completed'),
                step('create_service_from_sample', 'completed'),
                step('create_environment', 'pending'),
            ],
        })
        expect(guidedCreatedIds(view)).toEqual([
            { stepId: 'create_project', label: 'Project', id: 'project-1' },
            {
                stepId: 'create_service_from_sample',
                label: 'Service',
                id: 'service-1',
            },
        ])
    })
})

describe('health sweep', () => {
    it('names every item verdict', () => {
        expect(healthItemView(sweepItem({ status: 'pass' }))).toEqual({
            tone: 'live',
            word: 'Pass',
        })
        expect(healthItemView(sweepItem({ status: 'fail' }))).toEqual({
            tone: 'fault',
            word: 'Fail',
        })
        expect(healthItemView(sweepItem({ status: 'unknown' }))).toEqual({
            tone: 'idle',
            word: 'Not checked',
        })
    })

    it('passes only when the server overall passed and every item passed', () => {
        expect(
            sweepOverallView(
                sweepReport({
                    overall: 'pass',
                    items: [
                        sweepItem({}),
                        sweepItem({ id: 'ingress_dashboard' }),
                    ],
                })
            )
        ).toEqual({ tone: 'live', word: 'All checks passed' })
    })

    it('never reads green when an item failed, whatever overall claims', () => {
        expect(
            sweepOverallView(
                sweepReport({
                    overall: 'pass',
                    items: [sweepItem({ status: 'fail' })],
                })
            )
        ).toEqual({ tone: 'fault', word: 'Some checks failed' })
    })

    it('reads a failed overall as failed', () => {
        expect(
            sweepOverallView(sweepReport({ overall: 'fail', items: [] }))
        ).toEqual({ tone: 'fault', word: 'Some checks failed' })
    })

    it('does not claim a pass while an item is unchecked', () => {
        expect(
            sweepOverallView(
                sweepReport({
                    overall: 'unknown',
                    items: [sweepItem({ status: 'unknown' })],
                })
            )
        ).toEqual({ tone: 'idle', word: 'Not fully checked' })
    })

    it('summarises the counts, omitting zero parts', () => {
        expect(
            sweepSummary(
                sweepReport({
                    items: [
                        sweepItem({ status: 'pass' }),
                        sweepItem({ id: 'ingress_dashboard', status: 'fail' }),
                        sweepItem({
                            id: 'first_admin_sign_in',
                            status: 'unknown',
                        }),
                    ],
                })
            )
        ).toBe('1 passed · 1 failed · 1 not checked')
        expect(sweepSummary(sweepReport({ items: [] }))).toBe(
            'No checks recorded'
        )
    })
})
