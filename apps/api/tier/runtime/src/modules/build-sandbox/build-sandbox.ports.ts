import { Context, Effect } from 'effect'

import type {
    BuildAttestationInsert,
    BuildAttestationRow,
    BuildSandboxJobInsert,
    BuildSandboxJobRow,
    BuildWorkerInsert,
    BuildWorkerRow,
    BuildWorkerStatus,
} from '@deployer/schema/global/runtime/build-sandbox'

import { RuntimeDb, RuntimeDatabasePort } from '../../core/database/runtime-db'

import type {
    BuildAttestationInvalid,
    BuildSandboxStoreUnavailable,
} from './build-sandbox.errors'
import type {
    BuildAttestationExpected,
    BuildAttestationStatement,
    BuildAttestationVerificationInput,
    SignedBuildAttestation,
} from './build-sandbox.rules'

export type BuildSandboxRepositoryRequirements = RuntimeDb | RuntimeDatabasePort

type StoreEffect<A> = Effect.Effect<
    A,
    BuildSandboxStoreUnavailable,
    BuildSandboxRepositoryRequirements
>

export type BuildWorkerHeartbeatPatch = {
    readonly organizationId: string
    readonly workerId: string
    readonly capabilities: readonly string[]
    readonly status: BuildWorkerStatus
    readonly activeJobs: number
    readonly buildkitVersion: string | null
    readonly endpoint: string | null
    readonly labels: Readonly<Record<string, string>>
    readonly now: Date
}

export type BuildWorkerClaimInput = {
    readonly organizationId: string
    readonly workerId: string
    readonly now: Date
}

export type BuildWorkerReleaseInput = BuildWorkerClaimInput

export type BuildJobClaimInput = {
    readonly organizationId: string
    readonly workerId: string
    readonly leaseOwner: string
    readonly leaseExpiresAt: Date
    readonly attempt: number
    readonly now: Date
    readonly jobId?: string
}

export type BuildJobCompleteRecord = {
    readonly organizationId: string
    readonly jobId: string
    readonly leaseOwner: string
    readonly now: Date
    readonly result: Record<string, unknown>
    readonly attestation: BuildAttestationInsert
}

export type BuildJobFailRecord = {
    readonly organizationId: string
    readonly jobId: string
    readonly leaseOwner: string
    readonly now: Date
    readonly errorCode: string
    readonly errorMessage: string
}

export type BuildJobCancelRecord = {
    readonly organizationId: string
    readonly jobId: string
    readonly now: Date
    readonly reason: string
}

export type BuildSandboxRepositoryShape = {
    readonly findWorkerByNode: (
        organizationId: string,
        nodeId: string
    ) => StoreEffect<BuildWorkerRow | null>
    readonly findWorkerById: (
        organizationId: string,
        workerId: string
    ) => StoreEffect<BuildWorkerRow | null>
    readonly listWorkers: (
        organizationId: string
    ) => StoreEffect<readonly BuildWorkerRow[]>
    readonly upsertWorker: (
        values: BuildWorkerInsert
    ) => StoreEffect<BuildWorkerRow>
    readonly updateWorkerHeartbeat: (
        input: BuildWorkerHeartbeatPatch
    ) => StoreEffect<BuildWorkerRow | null>
    readonly claimWorkerSlot: (
        input: BuildWorkerClaimInput
    ) => StoreEffect<BuildWorkerRow | null>
    readonly releaseWorkerSlot: (
        input: BuildWorkerReleaseInput
    ) => StoreEffect<BuildWorkerRow | null>
    readonly findJobByAttempt: (
        organizationId: string,
        buildAttemptId: string
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly findJobById: (
        organizationId: string,
        jobId: string
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly insertJob: (
        values: BuildSandboxJobInsert
    ) => StoreEffect<BuildSandboxJobRow>
    readonly findNextQueuedJob: (
        organizationId: string
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly claimNextQueuedJob: (
        input: BuildJobClaimInput
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly completeJob: (
        input: BuildJobCompleteRecord
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly failJob: (
        input: BuildJobFailRecord
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly cancelJob: (
        input: BuildJobCancelRecord
    ) => StoreEffect<BuildSandboxJobRow | null>
    readonly createAttestation: (
        values: BuildAttestationInsert
    ) => StoreEffect<BuildAttestationRow>
    readonly getAttestationByJob: (
        organizationId: string,
        jobId: string
    ) => StoreEffect<BuildAttestationRow | null>
}

export type BuildSandboxClockShape = {
    readonly now: () => Effect.Effect<Date>
}

export class BuildSandboxClockPort extends Context.Service<
    BuildSandboxClockPort,
    BuildSandboxClockShape
>()('runtime/BuildSandboxClockPort') {
    static readonly live = class BuildSandboxClockImpl implements BuildSandboxClockShape {
        now(): Effect.Effect<Date> {
            return Effect.sync(() => new Date())
        }
    }
}

export type BuildAttestationSignerShape = {
    readonly sign: (
        statement: BuildAttestationStatement
    ) => Effect.Effect<SignedBuildAttestation, BuildAttestationInvalid>
    readonly verify: (
        input: BuildAttestationVerificationInput,
        expected?: BuildAttestationExpected
    ) => Effect.Effect<BuildAttestationStatement, BuildAttestationInvalid>
}

export class BuildAttestationSignerPort extends Context.Service<
    BuildAttestationSignerPort,
    BuildAttestationSignerShape
>()('runtime/BuildAttestationSignerPort') {}
