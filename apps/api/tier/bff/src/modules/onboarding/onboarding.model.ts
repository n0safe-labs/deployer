import {
    CHECKLIST_HREFS,
    CHECKLIST_ITEM_IDS,
    GUIDED_STEP_IDS,
    HEALTH_SWEEP_FIX_HREFS,
    HEALTH_SWEEP_ITEM_IDS,
    type ChecklistItem,
    type ChecklistItemId,
    type GuidedFirstProjectView,
    type GuidedStep,
    type GuidedStepId,
    type HealthSweepItem,
    type HealthSweepItemId,
    type HealthSweepReport,
} from '@deployer/bff-contracts/modules/onboarding'

import type {
    OnboardingFacts,
    ProbeOutcome,
    ProgressRecord,
    ProgressStepRecord,
} from './onboarding.ports'

/**
 * The pure half of onboarding: persisted facts in, screen shapes out.
 *
 * Every title, preview sentence, fix and href is spelled here once, so the
 * checklist, the guide preview and the sweep agree with each other and a
 * spec needs no runtime to pin the wording.
 */

// ── Guided first project ────────────────────────────────────────────────────

export const GUIDED_PROJECT_NAME = 'First project'
export const GUIDED_SERVICE_NAME = 'Sample service'
export const GUIDED_ENVIRONMENT_NAME = 'development'

const GUIDED_TITLES: Readonly<Record<GuidedStepId, string>> = {
    create_project: 'Create your first project',
    create_service_from_sample: 'Add the sample service',
    create_environment: 'Create the development environment',
}

const GUIDED_DESCRIPTIONS: Readonly<Record<GuidedStepId, string>> = {
    create_project:
        'A project groups your services, their environments and their domains.',
    create_service_from_sample:
        'Installs the bundled sample app from the template catalogue into your project. No deployment is triggered.',
    create_environment:
        'The environment your services run in first. The sample install may already have created it; then this step reuses it.',
}

/** The preview sentence a pending step shows before it runs. */
export function guidedStepWithPreview(
    step: ProgressStepRecord,
    view: {
        readonly projectId: string | null
        readonly sampleTemplateRef: string | null
    }
): GuidedStep {
    const id = step.id as GuidedStepId
    const preview =
        id === 'create_project'
            ? `Will create a project named "${GUIDED_PROJECT_NAME}".`
            : id === 'create_service_from_sample'
              ? view.sampleTemplateRef !== null
                  ? `Will install the sample template ${view.sampleTemplateRef} in your project.`
                  : 'Will install the bundled sample template in your project.'
              : `Will create a "${GUIDED_ENVIRONMENT_NAME}" environment in your project (or reuse the one the sample install made).`
    return {
        id,
        title: GUIDED_TITLES[id],
        description: GUIDED_DESCRIPTIONS[id],
        status: step.status,
        detail:
            step.status === 'completed' || step.status === 'failed'
                ? step.detail
                : preview,
    }
}

function defaultSteps(): readonly ProgressStepRecord[] {
    return GUIDED_STEP_IDS.map((id) => ({
        id,
        status: 'pending' as const,
        detail: null,
    }))
}

/** The stored steps in canonical order, with defaults for any missing. */
export function stepsOf(
    record: Pick<ProgressRecord, 'steps'> | null
): readonly ProgressStepRecord[] {
    const stored = new Map((record?.steps ?? []).map((step) => [step.id, step]))
    return defaultSteps().map((step) => stored.get(step.id) ?? step)
}

/** The guide view: the persisted row, or the not-started preview of it. */
export function guidedViewOf(
    record: ProgressRecord | null
): GuidedFirstProjectView {
    const view = {
        projectId: record?.projectId ?? null,
        sampleTemplateRef: record?.sampleTemplateRef ?? null,
    }
    return {
        status: record?.status ?? 'not_started',
        projectId: record?.projectId ?? null,
        serviceId: record?.serviceId ?? null,
        environmentId: record?.environmentId ?? null,
        sampleTemplateRef: record?.sampleTemplateRef ?? null,
        steps: stepsOf(record).map((step) => guidedStepWithPreview(step, view)),
        lastError: record?.lastError ?? null,
        completedAt: record?.completedAt?.toISOString() ?? null,
    }
}

export function guideCompletedOf(record: ProgressRecord | null): boolean {
    return record?.status === 'completed'
}

/**
 * The guide is offered only to an operator with no projects whose guide has
 * neither completed nor been dismissed. Projects created by hand make it
 * ineligible — never blocking, simply absent.
 */
export function eligibleForGuideOf(
    record: ProgressRecord | null,
    facts: Pick<OnboardingFacts, 'project'>
): boolean {
    if (facts.project !== null) return false
    if (record?.status === 'completed' || record?.status === 'dismissed')
        return false
    return true
}

// ── Checklist ───────────────────────────────────────────────────────────────

const CHECKLIST_COPY: Readonly<
    Record<
        ChecklistItemId,
        { title: string; description: string; pending: string }
    >
> = {
    project_exists: {
        title: 'Create a project',
        description: 'Your first project, created by the guide or by hand.',
        pending: 'No project exists in this organization yet.',
    },
    service_deployed: {
        title: 'Deploy a service',
        description: 'A service with a successful deployment behind it.',
        pending: 'No service has a successful deployment yet.',
    },
    domain_or_ingress_reachable: {
        title: 'Reach it through a domain',
        description:
            'A verified domain attached to a service, behind the ingress.',
        pending: 'Attach a verified domain to a service so it is reachable.',
    },
    first_release_succeeded: {
        title: 'Land the first release',
        description: 'The first deployment that completed successfully.',
        pending: 'No deployment has succeeded yet.',
    },
    alert_rule_exists: {
        title: 'Add an alert rule',
        description:
            'So the first failure pages someone instead of surprising you.',
        pending: 'No enabled alert rule covers this organization yet.',
    },
    backup_schedule_on: {
        title: 'Turn on the backup schedule',
        description: 'The platform backup schedule, enabled.',
        pending: 'The platform backup schedule is off.',
    },
    member_invited: {
        title: 'Invite a member',
        description: 'An invitation row in this organization.',
        pending: 'Nobody has been invited to this organization yet.',
    },
}

const UNVERIFIED_SOURCE: Readonly<Record<ChecklistItemId, string>> = {
    project_exists: 'the project list',
    service_deployed: 'the deployment ledger',
    domain_or_ingress_reachable: 'the domain registry',
    first_release_succeeded: 'the deployment ledger',
    alert_rule_exists: 'the alert rules',
    backup_schedule_on: 'the backup schedule',
    member_invited: 'the invitations',
}

function pendingOf(id: ChecklistItemId): ChecklistItem {
    const copy = CHECKLIST_COPY[id]
    return {
        id,
        title: copy.title,
        description: copy.description,
        status: 'pending',
        verifiable: true,
        evidence: null,
        href: CHECKLIST_HREFS[id],
        reason: copy.pending,
    }
}

function satisfiedOf(
    id: ChecklistItemId,
    evidence: ChecklistItem['evidence']
): ChecklistItem {
    const copy = CHECKLIST_COPY[id]
    return {
        id,
        title: copy.title,
        description: copy.description,
        status: 'satisfied',
        verifiable: true,
        evidence,
        href: evidence?.href ?? CHECKLIST_HREFS[id],
        reason: null,
    }
}

function unknownOf(id: ChecklistItemId): ChecklistItem {
    const copy = CHECKLIST_COPY[id]
    return {
        id,
        title: copy.title,
        description: copy.description,
        status: 'unknown',
        verifiable: false,
        evidence: null,
        href: CHECKLIST_HREFS[id],
        reason: `This item cannot be verified right now: ${UNVERIFIED_SOURCE[id]} could not be read. Nothing is ticked on a guess.`,
    }
}

/** The checklist, derived item by item from the persisted facts. */
export function checklistOf(facts: OnboardingFacts): readonly ChecklistItem[] {
    const byId = new Map<ChecklistItemId, ChecklistItem>()
    const set = (item: ChecklistItem) => byId.set(item.id, item)

    if (facts.unverified.includes('project_exists')) {
        set(unknownOf('project_exists'))
    } else if (facts.project !== null) {
        set(
            satisfiedOf('project_exists', {
                kind: 'project',
                ref: facts.project.id,
                label: facts.project.name,
                href: '/groups',
            })
        )
    } else {
        set(pendingOf('project_exists'))
    }

    if (facts.unverified.includes('service_deployed')) {
        set(unknownOf('service_deployed'))
    } else if (facts.deployedService !== null) {
        set(
            satisfiedOf('service_deployed', {
                kind: 'service',
                ref: facts.deployedService.serviceId,
                label: facts.deployedService.serviceName,
                href: `/services/${facts.deployedService.serviceId}`,
            })
        )
    } else {
        set(pendingOf('service_deployed'))
    }

    if (facts.unverified.includes('domain_or_ingress_reachable')) {
        set(unknownOf('domain_or_ingress_reachable'))
    } else if (facts.verifiedAttachedDomain !== null) {
        set(
            satisfiedOf('domain_or_ingress_reachable', {
                kind: 'domain',
                ref: facts.verifiedAttachedDomain.id,
                label: facts.verifiedAttachedDomain.domain,
                href: '/network/routes',
            })
        )
    } else if (facts.anyDomain) {
        const item = pendingOf('domain_or_ingress_reachable')
        set({
            ...item,
            reason: 'A domain exists, but none is both verified and attached to a service yet, so reachability through the ingress is not proven.',
        })
    } else {
        set(pendingOf('domain_or_ingress_reachable'))
    }

    if (facts.unverified.includes('first_release_succeeded')) {
        set(unknownOf('first_release_succeeded'))
    } else if (facts.firstSuccessfulRelease !== null) {
        set(
            satisfiedOf('first_release_succeeded', {
                kind: 'release',
                ref: facts.firstSuccessfulRelease.id,
                label: `First successful release ${facts.firstSuccessfulRelease.id.slice(0, 8)}`,
                href: `/releases/${facts.firstSuccessfulRelease.id}`,
            })
        )
    } else {
        set(pendingOf('first_release_succeeded'))
    }

    if (facts.unverified.includes('alert_rule_exists')) {
        set(unknownOf('alert_rule_exists'))
    } else if (facts.alertRule !== null) {
        set(
            satisfiedOf('alert_rule_exists', {
                kind: 'alert_rule',
                ref: facts.alertRule.id,
                label: facts.alertRule.name,
                href: '/settings/alerts',
            })
        )
    } else {
        set(pendingOf('alert_rule_exists'))
    }

    if (facts.unverified.includes('backup_schedule_on')) {
        set(unknownOf('backup_schedule_on'))
    } else if (facts.backupScheduleOn) {
        set(
            satisfiedOf('backup_schedule_on', {
                kind: 'backup_schedule',
                ref: 'default',
                label: 'Platform backup schedule',
                href: '/backups',
            })
        )
    } else {
        set(pendingOf('backup_schedule_on'))
    }

    if (facts.unverified.includes('member_invited')) {
        set(unknownOf('member_invited'))
    } else if (facts.invitation !== null) {
        set(
            satisfiedOf('member_invited', {
                kind: 'invitation',
                ref: facts.invitation.id,
                label: facts.invitation.email,
                href: '/organizations/members',
            })
        )
    } else {
        set(pendingOf('member_invited'))
    }

    return CHECKLIST_ITEM_IDS.map((id) => byId.get(id) ?? pendingOf(id))
}

// ── Health sweep ────────────────────────────────────────────────────────────

const SWEEP_COPY: Readonly<
    Record<HealthSweepItemId, { title: string; label: string; href: string }>
> = {
    api_reachable_ready: {
        title: 'API reachable and ready',
        label: 'Check platform health',
        href: HEALTH_SWEEP_FIX_HREFS.api_reachable_ready,
    },
    database_reachable_migrated: {
        title: 'Database reachable and migrated',
        label: 'Check platform health',
        href: HEALTH_SWEEP_FIX_HREFS.database_reachable_migrated,
    },
    ingress_dashboard: {
        title: 'Dashboard reachable through the ingress',
        label: 'Open the dashboard address settings',
        href: HEALTH_SWEEP_FIX_HREFS.ingress_dashboard,
    },
    first_admin_sign_in: {
        title: 'First admin can sign in',
        label: 'Open your account settings',
        href: HEALTH_SWEEP_FIX_HREFS.first_admin_sign_in,
    },
    background_workers_alive: {
        title: 'Background workers alive',
        label: 'Check platform health',
        href: HEALTH_SWEEP_FIX_HREFS.background_workers_alive,
    },
}

function fixOf(
    id: HealthSweepItemId,
    dashboardUrl: string | null
): HealthSweepItem['fix'] {
    const copy = SWEEP_COPY[id]
    const command =
        id === 'ingress_dashboard'
            ? dashboardUrl !== null
                ? `curl -fsSI ${dashboardUrl}`
                : 'deployer health'
            : id === 'first_admin_sign_in'
              ? 'deployer authz recover --grant-owner you@example.com'
              : 'deployer health'
    return { label: copy.label, href: copy.href, command }
}

/** Assemble one sweep report from the five probe verdicts. */
export function sweepReportOf(input: {
    readonly id: string | null
    readonly startedAt: Date
    readonly finishedAt: Date
    readonly outcomes: Readonly<Record<HealthSweepItemId, ProbeOutcome>>
    readonly dashboardUrl: string | null
}): HealthSweepReport {
    const items: readonly HealthSweepItem[] = HEALTH_SWEEP_ITEM_IDS.map(
        (id) => ({
            id,
            title: SWEEP_COPY[id].title,
            status: input.outcomes[id].status,
            evidence: input.outcomes[id].evidence,
            fix: fixOf(id, input.dashboardUrl),
        })
    )
    return {
        id: input.id,
        startedAt: input.startedAt.toISOString(),
        finishedAt: input.finishedAt.toISOString(),
        overall: overallOf(items),
        items: [...items],
    }
}

/** Fail beats unknown beats pass: a failure is never averaged away. */
export function overallOf(
    items: readonly Pick<HealthSweepItem, 'status'>[]
): HealthSweepReport['overall'] {
    if (items.some((item) => item.status === 'fail')) return 'fail'
    if (items.some((item) => item.status === 'unknown')) return 'unknown'
    return 'pass'
}
