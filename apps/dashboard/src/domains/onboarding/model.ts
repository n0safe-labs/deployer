import type {
    ChecklistItem,
    GuidedFirstProjectView,
    GuidedStep,
    GuidedStepId,
    HealthSweepItem,
    HealthSweepReport,
    OnboardingState,
} from '@deployer/bff-contracts/modules/onboarding'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure presentational mapping for the onboarding panels.
 *
 * Every word and tone here is derived from the server payload only: a checklist
 * item is done when the server says `satisfied`, a sweep item passes when the
 * server says `pass`, and the guided panel shows when the server says the
 * operator is eligible and has not finished. Nothing here ticks a box, marks a
 * step done, or invents a verdict the payload did not carry.
 */

/** The guided panel renders ONLY for an eligible, not-yet-completed operator. */
export function isGuideVisible(
    state:
        | Pick<OnboardingState, 'eligibleForGuide' | 'guideCompleted'>
        | null
        | undefined
): state is OnboardingState {
    return (
        state !== null &&
        state !== undefined &&
        state.eligibleForGuide &&
        !state.guideCompleted
    )
}

// ─── Checklist ────────────────────────────────────────────────────────────────

export interface ChecklistItemView {
    tone: Tone
    word: string
    /** Evidence label from the payload, e.g. "First successful release". */
    evidenceLabel: string | null
    /** Evidence ref from the payload, e.g. a release id or probe result. */
    evidenceRef: string | null
    /** Evidence link from the payload, when it carries one. */
    evidenceHref: string | null
    /**
     * The "cannot verify" sentence for an unknown/unverifiable item, else null.
     * Shown verbatim from `reason` when the server gave one.
     */
    cannotVerify: string | null
}

const CANNOT_VERIFY_FALLBACK = 'The platform cannot verify this yet.'

export function checklistItemView(item: ChecklistItem): ChecklistItemView {
    const tone: Tone =
        item.status === 'satisfied'
            ? 'live'
            : item.status === 'pending'
              ? 'idle'
              : 'idle'
    const word =
        item.status === 'satisfied'
            ? 'Done'
            : item.status === 'pending'
              ? 'To do'
              : 'Not checked'
    const unverifiable = !item.verifiable || item.status === 'unknown'
    return {
        tone,
        word,
        evidenceLabel: item.evidence?.label ?? null,
        evidenceRef: item.evidence?.ref ?? null,
        evidenceHref: item.evidence?.href ?? null,
        cannotVerify: unverifiable
            ? (item.reason ?? CANNOT_VERIFY_FALLBACK)
            : null,
    }
}

/** "3 of 7 done" — satisfied items only; unknown never counts as done. */
export function checklistSummary(items: readonly ChecklistItem[]): string {
    const done = items.filter((item) => item.status === 'satisfied').length
    return `${String(done)} of ${String(items.length)} done`
}

// ─── Guided first project ─────────────────────────────────────────────────────

export function guideStatusWord(
    status: GuidedFirstProjectView['status']
): string {
    switch (status) {
        case 'not_started':
            return 'Not started'
        case 'in_progress':
            return 'In progress'
        case 'completed':
            return 'Completed'
        case 'dismissed':
            return 'Dismissed'
    }
}

export function guidedStepView(step: GuidedStep): { tone: Tone; word: string } {
    switch (step.status) {
        case 'completed':
            return { tone: 'live', word: 'Done' }
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'skipped':
            return { tone: 'idle', word: 'Skipped' }
        case 'pending':
            return { tone: 'idle', word: 'To do' }
    }
}

/**
 * The next incomplete step: the first `pending` or `failed` step. A `running`
 * step is in flight on the server and is never offered as runnable here.
 */
export function nextGuidedStepId(
    guided: GuidedFirstProjectView
): GuidedStepId | null {
    const next = guided.steps.find(
        (step) => step.status === 'pending' || step.status === 'failed'
    )
    return next?.id ?? null
}

export interface GuidedCreatedId {
    stepId: GuidedStepId
    /** What the step created, in the panel's own words. */
    label: string
    id: string
}

/**
 * What each completed step created, from the ids in the payload. The href is
 * derived by the component (only the service id maps to a route builder; a
 * project or environment id alone does not name a screen here).
 */
export function guidedCreatedIds(
    guided: GuidedFirstProjectView
): GuidedCreatedId[] {
    const created: GuidedCreatedId[] = []
    for (const step of guided.steps) {
        if (step.status !== 'completed') continue
        if (step.id === 'create_project' && guided.projectId !== null) {
            created.push({
                stepId: step.id,
                label: 'Project',
                id: guided.projectId,
            })
        }
        if (
            step.id === 'create_service_from_sample' &&
            guided.serviceId !== null
        ) {
            created.push({
                stepId: step.id,
                label: 'Service',
                id: guided.serviceId,
            })
        }
        if (step.id === 'create_environment' && guided.environmentId !== null) {
            created.push({
                stepId: step.id,
                label: 'Environment',
                id: guided.environmentId,
            })
        }
    }
    return created
}

// ─── Health sweep ─────────────────────────────────────────────────────────────

export function healthItemView(item: HealthSweepItem): {
    tone: Tone
    word: string
} {
    switch (item.status) {
        case 'pass':
            return { tone: 'live', word: 'Pass' }
        case 'fail':
            return { tone: 'fault', word: 'Fail' }
        case 'unknown':
            return { tone: 'idle', word: 'Not checked' }
    }
}

/**
 * The overall verdict. It is never greener than the worst item: a report whose
 * overall claims `pass` while an item failed still reads as failed, and one
 * with an unchecked item never reads as passed. The server's `overall` is the
 * starting point; a failed item overrides it.
 */
export function sweepOverallView(report: HealthSweepReport): {
    tone: Tone
    word: string
} {
    const anyFail =
        report.overall === 'fail' ||
        report.items.some((item) => item.status === 'fail')
    if (anyFail) {
        return { tone: 'fault', word: 'Some checks failed' }
    }
    const allPass =
        report.overall === 'pass' &&
        report.items.every((item) => item.status === 'pass')
    if (allPass) {
        return { tone: 'live', word: 'All checks passed' }
    }
    return { tone: 'idle', word: 'Not fully checked' }
}

/** "3 passed · 1 failed · 1 not checked" — zero-count parts are omitted. */
export function sweepSummary(report: HealthSweepReport): string {
    const passed = report.items.filter((item) => item.status === 'pass').length
    const failed = report.items.filter((item) => item.status === 'fail').length
    const unchecked = report.items.filter(
        (item) => item.status === 'unknown'
    ).length
    const parts: string[] = []
    if (passed > 0) parts.push(`${String(passed)} passed`)
    if (failed > 0) parts.push(`${String(failed)} failed`)
    if (unchecked > 0) parts.push(`${String(unchecked)} not checked`)
    return parts.length === 0 ? 'No checks recorded' : parts.join(' · ')
}
