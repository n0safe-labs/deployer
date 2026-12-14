import { Context, Effect } from 'effect'

import {
    GUIDED_STEP_IDS,
    type GuidedStepId,
    type HealthSweepReport,
    type OnboardingState,
} from '@deployer/bff-contracts/modules/onboarding'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import {
    GuidedDependencyError,
    SampleTemplateUnavailableError,
} from '../onboarding.errors'
import {
    GUIDED_ENVIRONMENT_NAME,
    GUIDED_PROJECT_NAME,
    GUIDED_SERVICE_NAME,
    checklistOf,
    eligibleForGuideOf,
    guideCompletedOf,
    guidedViewOf,
    stepsOf,
    sweepReportOf,
} from '../onboarding.model'
import {
    OnboardingFactsPort,
    OnboardingGuidedPort,
    OnboardingProbesPort,
    OnboardingStorePort,
    type OnboardingActor,
    type OnboardingFacts,
    type ProgressRecord,
    type ProgressStepRecord,
    type SampleTemplate,
    type SweepRecord,
} from '../onboarding.ports'

import type { ProjectsWriteService } from '../../projects/services/projects-write.service'
import type { TemplateService } from '../../template/services/template.service'
import type { TemplateClientsPort } from '@/modules/template/template.clients.port'

export type OnboardingServiceOptions = {
    /** Injected so a spec is independent of the wall clock. */
    readonly now?: () => Date
    /** Injected so a spec does not depend on the shell that runs it. */
    readonly dashboardUrl?: () => string | null
}

type GuidedFailure = SampleTemplateUnavailableError | GuidedDependencyError

function failureSentence(error: GuidedFailure): string {
    return error instanceof SampleTemplateUnavailableError
        ? `No bundled sample template is available: ${error.reason}. Create a service manually from Templates (/templates), then run this step again.`
        : `${error.dependency} could not complete this step: ${error.reason}. Manual path: ${error.manualPath}.`
}

function sweepViewOf(record: SweepRecord | null): HealthSweepReport | null {
    if (record === null) return null
    return {
        id: record.id,
        startedAt: record.startedAt.toISOString(),
        finishedAt: record.finishedAt?.toISOString() ?? null,
        overall: record.overall,
        items: [...record.items],
    }
}

type MutableProgress = {
    status: ProgressRecord['status']
    projectId: string | null
    serviceId: string | null
    environmentId: string | null
    sampleTemplateRef: string | null
    steps: ProgressStepRecord[]
    lastError: string | null
    completedAt: Date | null
    dismissedAt: Date | null
}

type GuidedRequirements =
    | TemplateService
    | TemplateClientsPort
    | ProjectsWriteService
    | ProjectReadsPort

export type OnboardingServiceShape = {
    readonly state: (
        actor: OnboardingActor
    ) => Effect.Effect<
        OnboardingState,
        StorageFailure,
        OnboardingStorePort | OnboardingFactsPort | DatabasePort
    >
    readonly runGuidedStep: (
        actor: OnboardingActor,
        stepId: GuidedStepId
    ) => Effect.Effect<
        OnboardingState,
        GuidedFailure | StorageFailure,
        | OnboardingStorePort
        | OnboardingFactsPort
        | OnboardingGuidedPort
        | GuidedRequirements
        | DatabasePort
    >
    readonly dismissGuide: (
        actor: OnboardingActor
    ) => Effect.Effect<
        OnboardingState,
        StorageFailure,
        OnboardingStorePort | OnboardingFactsPort | DatabasePort
    >
    readonly runHealthSweep: (
        actor: OnboardingActor
    ) => Effect.Effect<
        HealthSweepReport,
        StorageFailure,
        OnboardingStorePort | OnboardingProbesPort | DatabasePort
    >
}

/**
 * First-run excellence, composed: the checklist from persisted facts, the
 * guided project through its owning services, and the health sweep as one
 * persisted probe run. Storage stays behind the store port and every write
 * to a foreign aggregate goes through the guided port.
 */
export class OnboardingService extends Context.Service<
    OnboardingService,
    OnboardingServiceShape
>()('bff/OnboardingService') {
    static readonly live = class OnboardingServiceImpl implements OnboardingServiceShape {
        constructor(private readonly options: OnboardingServiceOptions = {}) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private dashboardUrl(): string | null {
            if (this.options.dashboardUrl !== undefined)
                return this.options.dashboardUrl()
            const configured = process.env.DASHBOARD_URL?.trim() ?? ''
            return configured === '' ? null : configured
        }

        state(
            actor: OnboardingActor
        ): ReturnType<OnboardingServiceShape['state']> {
            return Effect.gen(function* () {
                const store = yield* OnboardingStorePort
                const factsPort = yield* OnboardingFactsPort
                const facts: OnboardingFacts = yield* factsPort.facts(
                    actor.organizationId
                )
                const record = yield* store.loadProgress(
                    actor.organizationId,
                    actor.userId
                )
                const sweep = yield* store.latestSweep(actor.organizationId)
                return {
                    checklist: [...checklistOf(facts)],
                    guided: guidedViewOf(record),
                    healthSweep: sweepViewOf(sweep),
                    eligibleForGuide: eligibleForGuideOf(record, facts),
                    guideCompleted: guideCompletedOf(record),
                }
            })
        }

        runGuidedStep(
            actor: OnboardingActor,
            stepId: GuidedStepId
        ): ReturnType<OnboardingServiceShape['runGuidedStep']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* OnboardingStorePort
                const existing = yield* store.loadProgress(
                    actor.organizationId,
                    actor.userId
                )
                if (
                    existing?.status === 'completed' ||
                    existing?.status === 'dismissed'
                ) {
                    // The guide is closed; a retry is a no-op read, never a
                    // second run of steps that already happened.
                    return yield* this.state(actor)
                }

                const progress: MutableProgress = {
                    status: 'in_progress',
                    projectId: existing?.projectId ?? null,
                    serviceId: existing?.serviceId ?? null,
                    environmentId: existing?.environmentId ?? null,
                    sampleTemplateRef: existing?.sampleTemplateRef ?? null,
                    steps: [...stepsOf(existing)],
                    lastError: existing?.lastError ?? null,
                    completedAt: null,
                    dismissedAt: null,
                }
                const save = () =>
                    store.upsertProgress({
                        organizationId: actor.organizationId,
                        userId: actor.userId,
                        status: progress.status,
                        projectId: progress.projectId,
                        serviceId: progress.serviceId,
                        environmentId: progress.environmentId,
                        sampleTemplateRef: progress.sampleTemplateRef,
                        steps: progress.steps,
                        lastError: progress.lastError,
                        completedAt: progress.completedAt,
                        dismissedAt: progress.dismissedAt,
                    })

                const target = GUIDED_STEP_IDS.indexOf(stepId)
                for (let index = 0; index <= target; index += 1) {
                    const step = progress.steps[index]
                    if (step === undefined || step.status === 'completed')
                        continue
                    progress.steps[index] = {
                        id: step.id,
                        status: 'running',
                        detail: null,
                    }
                    yield* save()

                    const outcome = yield* Effect.matchEffect(
                        this.executeStep(progress, step.id as GuidedStepId),
                        {
                            onFailure: (error) =>
                                Effect.succeed({
                                    _tag: 'Left' as const,
                                    left: error,
                                }),
                            onSuccess: (value) =>
                                Effect.succeed({
                                    _tag: 'Right' as const,
                                    right: value,
                                }),
                        }
                    )
                    if (outcome._tag === 'Left') {
                        const sentence = failureSentence(outcome.left)
                        progress.steps[index] = {
                            id: step.id,
                            status: 'failed',
                            detail: sentence,
                        }
                        progress.lastError = sentence
                        progress.status = 'in_progress'
                        yield* save()
                        return yield* outcome.left
                    }
                    progress.steps[index] = {
                        id: step.id,
                        status: 'completed',
                        detail: outcome.right,
                    }
                    progress.lastError = null
                    yield* save()
                }

                if (
                    progress.steps.every((step) => step.status === 'completed')
                ) {
                    progress.status = 'completed'
                    progress.completedAt = this.now()
                    yield* save()
                }
                return yield* this.state(actor)
            })
        }

        dismissGuide(
            actor: OnboardingActor
        ): ReturnType<OnboardingServiceShape['dismissGuide']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* OnboardingStorePort
                const existing = yield* store.loadProgress(
                    actor.organizationId,
                    actor.userId
                )
                if (existing?.status !== 'completed') {
                    yield* store.upsertProgress({
                        organizationId: actor.organizationId,
                        userId: actor.userId,
                        status: 'dismissed',
                        projectId: existing?.projectId ?? null,
                        serviceId: existing?.serviceId ?? null,
                        environmentId: existing?.environmentId ?? null,
                        sampleTemplateRef: existing?.sampleTemplateRef ?? null,
                        steps: stepsOf(existing),
                        lastError: existing?.lastError ?? null,
                        completedAt: null,
                        dismissedAt: this.now(),
                    })
                }
                return yield* this.state(actor)
            })
        }

        runHealthSweep(
            actor: OnboardingActor
        ): ReturnType<OnboardingServiceShape['runHealthSweep']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* OnboardingStorePort
                const probes = yield* OnboardingProbesPort
                const startedAt = this.now()
                const [api, database, ingress, firstAdmin, workers] =
                    yield* Effect.all(
                        [
                            probes.apiReady(),
                            probes.database(),
                            probes.ingressDashboard(),
                            probes.firstAdmin(),
                            probes.backgroundWorkers(),
                        ],
                        { concurrency: 'unbounded' }
                    )
                const finishedAt = this.now()
                const outcomes = {
                    api_reachable_ready: api,
                    database_reachable_migrated: database,
                    ingress_dashboard: ingress,
                    first_admin_sign_in: firstAdmin,
                    background_workers_alive: workers,
                }
                const draft = sweepReportOf({
                    id: null,
                    startedAt,
                    finishedAt,
                    outcomes,
                    dashboardUrl: this.dashboardUrl(),
                })
                const inserted = yield* store.insertSweep({
                    organizationId: actor.organizationId,
                    initiatedBy: actor.userId,
                    overall: draft.overall,
                    items: draft.items,
                    startedAt,
                    finishedAt,
                })
                return sweepReportOf({
                    id: inserted.id,
                    startedAt,
                    finishedAt,
                    outcomes,
                    dashboardUrl: this.dashboardUrl(),
                })
            })
        }

        private executeStep(
            progress: MutableProgress,
            stepId: GuidedStepId
        ): Effect.Effect<
            string,
            GuidedFailure,
            OnboardingGuidedPort | GuidedRequirements
        > {
            return Effect.gen(function* () {
                const guided = yield* OnboardingGuidedPort
                if (stepId === 'create_project') {
                    if (progress.projectId !== null) {
                        return `Reused the project this guide already created (${progress.projectId}).`
                    }
                    const created = yield* guided.createProject({
                        name: GUIDED_PROJECT_NAME,
                        description:
                            'Created by the guided first project. Edit or delete it freely.',
                    })
                    progress.projectId = created.id
                    return `Created project "${created.name}" (${created.id}).`
                }
                if (stepId === 'create_service_from_sample') {
                    if (progress.serviceId !== null) {
                        return `Reused the sample service this guide already installed (${progress.serviceId}).`
                    }
                    const template: SampleTemplate =
                        yield* guided.findSampleTemplate()
                    progress.sampleTemplateRef = template.ref
                    const installed = yield* guided.installSample({
                        projectId: progress.projectId ?? '',
                        template,
                        name: GUIDED_SERVICE_NAME,
                        environment: GUIDED_ENVIRONMENT_NAME,
                    })
                    progress.serviceId = installed.serviceId
                    if (installed.environmentId !== null) {
                        progress.environmentId = installed.environmentId
                    }
                    return `Installed the sample template ${template.ref} as "${GUIDED_SERVICE_NAME}" (${installed.serviceId}).`
                }
                if (progress.environmentId !== null) {
                    return `Reused the environment this guide already created (${progress.environmentId}).`
                }
                const ensured = yield* guided.ensureEnvironment({
                    projectId: progress.projectId ?? '',
                    name: GUIDED_ENVIRONMENT_NAME,
                })
                progress.environmentId = ensured.id
                return `Created the "${GUIDED_ENVIRONMENT_NAME}" environment (${ensured.id}).`
            })
        }
    }
}
