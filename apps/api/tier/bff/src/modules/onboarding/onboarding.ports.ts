import { Context, Effect } from 'effect'

import type {
    ChecklistItemId,
    HealthSweepItem,
    HealthSweepItemId,
    HealthSweepReport,
} from '@deployer/bff-contracts/modules/onboarding'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { ProjectReadsPort } from '@/clients/service-clients.clients.port'
import type { TemplateClientsPort } from '@/modules/template/template.clients.port'

import type {
    GuidedDependencyError,
    SampleTemplateUnavailableError,
} from './onboarding.errors'
import type { ProjectsWriteService } from '../projects/services/projects-write.service'
import type { TemplateService } from '../template/services/template.service'

/** Who is acting, read from the verified session and the tenant edge. */
export type OnboardingActor = {
    readonly userId: string
    readonly organizationId: string
}

// ── Persisted progress and sweep runs ───────────────────────────────────────

export type ProgressStatus =
    'not_started' | 'in_progress' | 'completed' | 'dismissed'

export type ProgressStepStatus =
    'pending' | 'running' | 'completed' | 'failed' | 'skipped'

export type ProgressStepRecord = {
    readonly id: string
    readonly status: ProgressStepStatus
    readonly detail: string | null
}

/** The guide's row as the BFF reads it; services never see a Drizzle row. */
export type ProgressRecord = {
    readonly id: string
    readonly organizationId: string
    readonly userId: string
    readonly status: ProgressStatus
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly sampleTemplateRef: string | null
    readonly steps: readonly ProgressStepRecord[]
    readonly lastError: string | null
    readonly completedAt: Date | null
    readonly dismissedAt: Date | null
    readonly rowVersion: number
    readonly updatedAt: Date
}

export type ProgressUpsert = {
    readonly organizationId: string
    readonly userId: string
    readonly status: ProgressStatus
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly sampleTemplateRef: string | null
    readonly steps: readonly ProgressStepRecord[]
    readonly lastError: string | null
    readonly completedAt: Date | null
    readonly dismissedAt: Date | null
}

export type SweepRecord = {
    readonly id: string
    readonly overall: HealthSweepReport['overall']
    readonly items: readonly HealthSweepItem[]
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type SweepInsert = {
    readonly organizationId: string
    readonly initiatedBy: string
    readonly overall: HealthSweepReport['overall']
    readonly items: readonly HealthSweepItem[]
    readonly startedAt: Date
    readonly finishedAt: Date
}

/**
 * The BFF's own onboarding tables (`onboarding_progress`, `health_sweep_runs`).
 * Reads and writes are organization-scoped; the repository is the only place
 * that speaks Drizzle here.
 */
export type OnboardingStore = {
    readonly loadProgress: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<ProgressRecord | null, StorageFailure, DatabasePort>
    readonly upsertProgress: (
        input: ProgressUpsert
    ) => Effect.Effect<ProgressRecord, StorageFailure, DatabasePort>
    readonly latestSweep: (
        organizationId: string
    ) => Effect.Effect<SweepRecord | null, StorageFailure, DatabasePort>
    readonly insertSweep: (
        input: SweepInsert
    ) => Effect.Effect<SweepRecord, StorageFailure, DatabasePort>
}

export class OnboardingStorePort extends Context.Service<
    OnboardingStorePort,
    OnboardingStore
>()('bff/OnboardingStorePort') {}

// ── Checklist facts ─────────────────────────────────────────────────────────

/**
 * The persisted facts the checklist derives from, scoped to one organization.
 * A fact is `null` when no row proves it; `unverified` names the items whose
 * source could not be read at all, which the checklist answers `unknown`
 * rather than a guessed `pending`.
 */
export type OnboardingFacts = {
    readonly project: { readonly id: string; readonly name: string } | null
    readonly deployedService: {
        readonly serviceId: string
        readonly serviceName: string
        readonly deploymentId: string
    } | null
    readonly firstSuccessfulRelease: {
        readonly id: string
        readonly serviceId: string
    } | null
    readonly verifiedAttachedDomain: {
        readonly id: string
        readonly domain: string
    } | null
    readonly anyDomain: boolean
    readonly alertRule: { readonly id: string; readonly name: string } | null
    readonly backupScheduleOn: boolean
    readonly invitation: {
        readonly id: string
        readonly email: string
    } | null
    readonly unverified: readonly ChecklistItemId[]
}

export type OnboardingFactsReader = {
    readonly facts: (
        organizationId: string
    ) => Effect.Effect<OnboardingFacts, never, DatabasePort>
}

export class OnboardingFactsPort extends Context.Service<
    OnboardingFactsPort,
    OnboardingFactsReader
>()('bff/OnboardingFactsPort') {}

// ── Guided writes, through their owners ─────────────────────────────────────

export type SampleTemplate = {
    readonly templateId: string
    readonly key: string
    readonly name: string
    readonly version: string
    /** The `key@version` reference persisted on the progress row. */
    readonly ref: string
}

export type GuidedInstallResult = {
    readonly serviceId: string
    readonly environmentId: string | null
}

/**
 * The writes the guide performs, each through the service that owns the
 * aggregate: projects through `ProjectsWriteService`, the sample through
 * `TemplateService.install`, environments through the project owner. This
 * module never inserts into those domains' tables itself. Failures are the
 * typed dependency errors the guide records as `lastError`.
 */
type GuidedRequirements =
    | TemplateService
    | TemplateClientsPort
    | ProjectsWriteService
    | ProjectReadsPort

export type OnboardingGuided = {
    readonly findSampleTemplate: () => Effect.Effect<
        SampleTemplate,
        SampleTemplateUnavailableError,
        GuidedRequirements
    >
    readonly createProject: (input: {
        readonly name: string
        readonly description: string
    }) => Effect.Effect<
        { readonly id: string; readonly name: string },
        GuidedDependencyError,
        GuidedRequirements
    >
    readonly installSample: (input: {
        readonly projectId: string
        readonly template: SampleTemplate
        readonly name: string
        readonly environment: string
    }) => Effect.Effect<
        GuidedInstallResult,
        GuidedDependencyError,
        GuidedRequirements
    >
    readonly ensureEnvironment: (input: {
        readonly projectId: string
        readonly name: string
    }) => Effect.Effect<
        { readonly id: string },
        GuidedDependencyError,
        GuidedRequirements
    >
}

export class OnboardingGuidedPort extends Context.Service<
    OnboardingGuidedPort,
    OnboardingGuided
>()('bff/OnboardingGuidedPort') {}

// ── Health-sweep probes ─────────────────────────────────────────────────────

/** One probe's raw verdict; the model adds the title and the fix. */
export type ProbeOutcome = {
    readonly status: HealthSweepItem['status']
    readonly evidence: string | null
}

export type HealthProbeOutcomes = Readonly<
    Record<HealthSweepItemId, ProbeOutcome>
>

/**
 * The five post-setup probes. Each is a live check against its owner (own
 * readiness, the database, the configured dashboard URL, the first-admin user
 * row, the worker heartbeats) — never a guess, and never a credential attempt.
 */
export type OnboardingProbes = {
    readonly apiReady: () => Effect.Effect<ProbeOutcome>
    readonly database: () => Effect.Effect<ProbeOutcome, never, DatabasePort>
    readonly ingressDashboard: () => Effect.Effect<ProbeOutcome>
    readonly firstAdmin: () => Effect.Effect<ProbeOutcome, never, DatabasePort>
    readonly backgroundWorkers: () => Effect.Effect<
        ProbeOutcome,
        never,
        DatabasePort
    >
}

export class OnboardingProbesPort extends Context.Service<
    OnboardingProbesPort,
    OnboardingProbes
>()('bff/OnboardingProbesPort') {}
