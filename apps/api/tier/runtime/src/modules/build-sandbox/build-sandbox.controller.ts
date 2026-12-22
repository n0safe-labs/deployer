import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import {
    buildAttestationSchema,
    buildSandboxContract,
    buildSandboxJobSchema,
    buildWorkerSchema,
    type BuildAttestationContract,
    type BuildSandboxJobContract,
    type BuildWorkerContract,
} from '@deployer/runtime-contracts/modules/build-sandbox/index'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import type {
    BuildAttestationRow,
    BuildSandboxJobRow,
    BuildWorkerRow,
} from '@deployer/schema/global/runtime/build-sandbox'

import { BuildSandboxPool } from './build-sandbox.service'

const BUILD_SANDBOX_ROLES = ['superAdmin', 'admin', 'operator'] as const

const BUILD_SANDBOX_ACCESS_REASON =
    'build sandbox pool registration, enqueue, lease dispatch and signed attestation completion are platform runtime operations scoped to the authenticated organization; builders never receive control credentials and every lease/attestation is verified by the service'

function iso(value: Date | string | null): string | null {
    if (value === null) return null
    return value instanceof Date ? value.toISOString() : value
}

function isoRequired(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value
}

function workerView(row: BuildWorkerRow): BuildWorkerContract {
    return buildWorkerSchema.parse({
        id: row.id,
        organizationId: row.organizationId,
        nodeId: row.nodeId,
        memberKind: row.memberKind,
        displayName: row.displayName,
        capabilities: [...row.capabilities],
        status: row.status,
        rootless: row.rootless,
        buildkitVersion: row.buildkitVersion,
        endpoint: row.endpoint,
        labels: { ...row.labels },
        maxJobs: row.maxJobs,
        activeJobs: row.activeJobs,
        lastHeartbeatAt: iso(row.lastHeartbeatAt),
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
        rowVersion: row.rowVersion,
    })
}

function jobView(row: BuildSandboxJobRow): BuildSandboxJobContract {
    return buildSandboxJobSchema.parse({
        id: row.id,
        organizationId: row.organizationId,
        buildAttemptId: row.buildAttemptId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workerId: row.workerId,
        status: row.status,
        priority: row.priority,
        payload: { ...row.payload },
        egressPolicy: { ...row.egressPolicy },
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: iso(row.leaseExpiresAt),
        attempts: row.attempts,
        result: row.result === null ? null : { ...row.result },
        errorCode: row.errorCode,
        errorMessage: row.errorMessage,
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
        rowVersion: row.rowVersion,
    })
}

function attestationView(row: BuildAttestationRow): BuildAttestationContract {
    return buildAttestationSchema.parse({
        id: row.id,
        organizationId: row.organizationId,
        jobId: row.jobId,
        buildAttemptId: row.buildAttemptId,
        statement: { ...row.statement },
        statementHash: row.statementHash,
        signerKeyId: row.signerKeyId,
        signerPublicKey: row.signerPublicKey,
        signature: row.signature,
        verified: row.verified,
        signedAt: isoRequired(row.signedAt),
        createdAt: isoRequired(row.createdAt),
    })
}

/**
 * Internal runtime build sandbox controller (unwired until the I07 integration
 * module is registered). Every procedure declares the runtime platform-role
 * gate and one access-deferred declaration; the service holds every rule.
 */
@Controller()
export class BuildSandboxController {
    @Implement(buildSandboxContract.registerBuilder)
    registerBuilder() {
        return procedure(buildSandboxContract.registerBuilder)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const worker = yield* pool.registerBuilder({
                    ...input.body,
                    organizationId: currentOrganizationId(),
                })
                return workerView(worker)
            })
    }

    @Implement(buildSandboxContract.heartbeat)
    heartbeat() {
        return procedure(buildSandboxContract.heartbeat)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const worker = yield* pool.heartbeat(input.params.workerId, {
                    ...input.body,
                    organizationId: currentOrganizationId(),
                })
                return workerView(worker)
            })
    }

    @Implement(buildSandboxContract.enqueueJob)
    enqueueJob() {
        return procedure(buildSandboxContract.enqueueJob)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const job = yield* pool.enqueueJob({
                    ...input.body,
                    organizationId: currentOrganizationId(),
                })
                return jobView(job)
            })
    }

    @Implement(buildSandboxContract.dispatchNext)
    dispatchNext() {
        return procedure(buildSandboxContract.dispatchNext)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const result = yield* pool.dispatchNext(
                    input.body.leaseOwner,
                    new Date(),
                    input.body.leaseMs,
                    {
                        ...(input.body.requiredCapabilities === undefined
                            ? {}
                            : {
                                  requiredCapabilities:
                                      input.body.requiredCapabilities,
                              }),
                        ...(input.body.labels === undefined
                            ? {}
                            : { labels: input.body.labels }),
                        ...(input.body.region === undefined
                            ? {}
                            : { region: input.body.region }),
                        organizationId: currentOrganizationId(),
                    }
                )
                if (result === null) return { job: null, worker: null }
                return {
                    job: jobView(result.job),
                    worker: workerView(result.worker),
                }
            })
    }

    @Implement(buildSandboxContract.completeJob)
    completeJob() {
        return procedure(buildSandboxContract.completeJob)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const result = yield* pool.completeJob({
                    organizationId: currentOrganizationId(),
                    jobId: input.body.jobId,
                    leaseOwner: input.body.leaseOwner,
                    attestation: input.body.attestation,
                    ...(input.body.imageDigest === undefined
                        ? {}
                        : { imageDigest: input.body.imageDigest }),
                    ...(input.body.sourceDigest === undefined
                        ? {}
                        : { sourceDigest: input.body.sourceDigest }),
                    ...(input.body.expectedSignerKeyId === undefined
                        ? {}
                        : {
                              expectedSignerKeyId:
                                  input.body.expectedSignerKeyId,
                          }),
                    ...(input.body.result === undefined
                        ? {}
                        : { result: input.body.result }),
                })
                return {
                    job: jobView(result.job),
                    attestation: attestationView(result.attestation),
                }
            })
    }

    @Implement(buildSandboxContract.failJob)
    failJob() {
        return procedure(buildSandboxContract.failJob)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const job = yield* pool.failJob({
                    ...input.body,
                    organizationId: currentOrganizationId(),
                })
                return jobView(job)
            })
    }

    @Implement(buildSandboxContract.cancelJob)
    cancelJob() {
        return procedure(buildSandboxContract.cancelJob)
            .use(requireAuth())
            .use(requirePlatformRole([...BUILD_SANDBOX_ROLES]))
            .use(accessDeferred(BUILD_SANDBOX_ACCESS_REASON))
            .effect(function* ({ input }) {
                const pool = yield* BuildSandboxPool
                const job = yield* pool.cancelJob({
                    ...input.body,
                    organizationId: currentOrganizationId(),
                })
                return jobView(job)
            })
    }
}
