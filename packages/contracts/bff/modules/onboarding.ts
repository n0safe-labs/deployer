import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * First-run excellence (D09): the guided first project, the onboarding
 * checklist and the post-setup health sweep — one state read, two guided
 * mutations, one sweep run.
 *
 * ── EVERY CHECKLIST ITEM IS DERIVED, NEVER TICKED ───────────────────────────
 * No procedure here ticks a checklist item. Each item is derived server-side
 * from persisted facts (a project row, a successful deployment, a verified
 * domain-or-ingress attachment, an enabled alert rule, an enabled backup
 * schedule, an invitation row) and carries the evidence that satisfies it:
 * the real id plus the screen that shows it. An item the platform cannot
 * verify answers `unknown` with `verifiable: false` and a reason, never a
 * guessed green.
 *
 * ── THE GUIDE IS RESUMABLE AND NEVER BLOCKING ───────────────────────────────
 * `eligibleForGuide` is true only when the operator has no projects and the
 * guide has neither completed nor been dismissed. Each step's `detail` is
 * its preview while pending ("will create …"), its result when completed,
 * and its failure sentence when failed — the state payload is what the
 * dashboard shows BEFORE a step runs, so the operator sees what will be
 * created. A failed step records `lastError` and stays resumable.
 *
 * ── THE SWEEP IS ONE PERSISTED RUN ──────────────────────────────────────────
 * `runHealthSweep` probes once, persists the whole report, and returns it;
 * `state.healthSweep` is the latest persisted run (null before the first),
 * never a fresh probe disguised as history.
 */

/** Where each checklist item is satisfied, as the dashboard routes it. */
export const CHECKLIST_HREFS = {
    project_exists: '/groups',
    service_deployed: '/services',
    domain_or_ingress_reachable: '/network/routes',
    first_release_succeeded: '/releases',
    alert_rule_exists: '/settings/alerts',
    backup_schedule_on: '/backups',
    member_invited: '/organizations/members',
} as const

/** The screen a health-sweep fix sends the operator to, per probe. */
export const HEALTH_SWEEP_FIX_HREFS = {
    api_reachable_ready: '/platform-health',
    database_reachable_migrated: '/platform-health',
    ingress_dashboard: '/settings/status-page',
    first_admin_sign_in: '/settings/account',
    background_workers_alive: '/platform-health',
} as const

export const CHECKLIST_ITEM_IDS = [
    'project_exists',
    'service_deployed',
    'domain_or_ingress_reachable',
    'first_release_succeeded',
    'alert_rule_exists',
    'backup_schedule_on',
    'member_invited',
] as const
export type ChecklistItemId = (typeof CHECKLIST_ITEM_IDS)[number]

export const checklistItemIdSchema = z.enum(CHECKLIST_ITEM_IDS)

export const checklistItemStatusSchema = z.enum([
    'satisfied',
    'pending',
    'unknown',
])
export type ChecklistItemStatus = z.output<typeof checklistItemStatusSchema>

export const checklistEvidenceSchema = z.object({
    /** What kind of row satisfies the item (`project`, `deployment`, …). */
    kind: z.string(),
    /** The satisfying row's real id. */
    ref: z.string(),
    label: z.string(),
    /** The screen that shows the evidence; null when there is no screen. */
    href: z.string().nullable(),
})
export type ChecklistEvidence = z.output<typeof checklistEvidenceSchema>

export const checklistItemSchema = z.object({
    id: checklistItemIdSchema,
    title: z.string(),
    description: z.string(),
    status: checklistItemStatusSchema,
    /** False when the platform has no persisted fact that could prove this. */
    verifiable: z.boolean(),
    evidence: checklistEvidenceSchema.nullable(),
    /** Where the operator goes to satisfy the item. */
    href: z.string(),
    /** Why the item is pending or unknown; null when satisfied. */
    reason: z.string().nullable(),
})
export type ChecklistItem = z.output<typeof checklistItemSchema>

export const GUIDED_STEP_IDS = [
    'create_project',
    'create_service_from_sample',
    'create_environment',
] as const
export type GuidedStepId = (typeof GUIDED_STEP_IDS)[number]

export const guidedStepIdSchema = z.enum(GUIDED_STEP_IDS)

export const guidedStepSchema = z.object({
    id: guidedStepIdSchema,
    title: z.string(),
    description: z.string(),
    status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped']),
    /**
     * The step's preview while pending (what it will create), its result when
     * completed, and its failure sentence when failed.
     */
    detail: z.string().nullable(),
})
export type GuidedStep = z.output<typeof guidedStepSchema>

export const guidedFirstProjectViewSchema = z.object({
    status: z.enum(['not_started', 'in_progress', 'completed', 'dismissed']),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environmentId: z.string().nullable(),
    sampleTemplateRef: z.string().nullable(),
    steps: z.array(guidedStepSchema),
    lastError: z.string().nullable(),
    completedAt: z.string().nullable(),
})
export type GuidedFirstProjectView = z.output<
    typeof guidedFirstProjectViewSchema
>

export const HEALTH_SWEEP_ITEM_IDS = [
    'api_reachable_ready',
    'database_reachable_migrated',
    'ingress_dashboard',
    'first_admin_sign_in',
    'background_workers_alive',
] as const
export type HealthSweepItemId = (typeof HEALTH_SWEEP_ITEM_IDS)[number]

export const healthSweepItemIdSchema = z.enum(HEALTH_SWEEP_ITEM_IDS)

export const healthSweepFixSchema = z.object({
    label: z.string(),
    href: z.string().nullable(),
    /** The exact shell command that performs the fix, when one exists. */
    command: z.string().nullable(),
})
export type HealthSweepFix = z.output<typeof healthSweepFixSchema>

export const healthSweepItemSchema = z.object({
    id: healthSweepItemIdSchema,
    title: z.string(),
    status: z.enum(['pass', 'fail', 'unknown']),
    evidence: z.string().nullable(),
    fix: healthSweepFixSchema,
})
export type HealthSweepItem = z.output<typeof healthSweepItemSchema>

export const healthSweepReportSchema = z.object({
    id: z.string().nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    overall: z.enum(['pass', 'fail', 'unknown']),
    items: z.array(healthSweepItemSchema),
})
export type HealthSweepReport = z.output<typeof healthSweepReportSchema>

export const onboardingStateSchema = z.object({
    checklist: z.array(checklistItemSchema),
    guided: guidedFirstProjectViewSchema,
    healthSweep: healthSweepReportSchema.nullable(),
    eligibleForGuide: z.boolean(),
    guideCompleted: z.boolean(),
})
export type OnboardingState = z.output<typeof onboardingStateSchema>

export const runGuidedStepRequestSchema = z.object({
    stepId: guidedStepIdSchema,
})
export type RunGuidedStepRequest = z.output<typeof runGuidedStepRequestSchema>

/** The sweep takes no input: the probes are the platform's own facts. */
export const runHealthSweepRequestSchema = z.object({})
export type RunHealthSweepRequest = z.output<typeof runHealthSweepRequestSchema>

/** Dismissing the guide takes no input either; the acting user is the session's. */
export const dismissGuideRequestSchema = z.object({})
export type DismissGuideRequest = z.output<typeof dismissGuideRequestSchema>

const onboardingStateOps = standard.zod(
    onboardingStateSchema,
    'onboardingState'
)
const healthSweepOps = standard.zod(healthSweepReportSchema, 'healthSweep')

/**
 * The onboarding surface. Procedure names are the pinned wire names:
 * `onboarding.state`, `onboarding.runGuidedStep`, `onboarding.dismissGuide`,
 * `onboarding.runHealthSweep`.
 */
export const onboardingContract = oc.router({
    /** The checklist, the guided progress and the latest sweep, composed. */
    state: onboardingStateOps
        .list()
        .path('/onboarding/state')
        // A required (empty) query keeps the procedure's initial context an object,
        // not `undefined`: `accessSelf` is typed against the input object, and an
        // optional input makes the dependency middleware's type unassignable
        // (the inbox bell contract precedent).
        .input((b) => b.query(z.object({})))
        .output(onboardingStateSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build(),

    /** Run (or resume) one guided step; answers the refreshed state. */
    runGuidedStep: onboardingStateOps
        .create()
        .path('/onboarding/guided-steps')
        .input((b) => b.body(runGuidedStepRequestSchema))
        .output(onboardingStateSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build(),

    /** Record that the guide was dismissed; it never reappears for this user. */
    dismissGuide: onboardingStateOps
        .create()
        .path('/onboarding/dismiss-guide')
        .input((b) => b.body(dismissGuideRequestSchema))
        .output(onboardingStateSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build(),

    /** Probe once, persist the report, and return it. */
    runHealthSweep: healthSweepOps
        .create()
        .path('/onboarding/health-sweep')
        .input((b) => b.body(runHealthSweepRequestSchema))
        .output(healthSweepReportSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build(),
})

export type OnboardingContract = typeof onboardingContract
