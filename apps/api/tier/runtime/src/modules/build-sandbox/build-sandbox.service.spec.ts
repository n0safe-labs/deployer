import { generateKeyPairSync } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    BuildAttestationInsert,
    BuildAttestationRow,
    BuildSandboxJobInsert,
    BuildSandboxJobRow,
    BuildWorkerInsert,
    BuildWorkerRow,
} from '@deployer/schema/global/runtime/build-sandbox'

import { RuntimeDb, RuntimeDatabasePort } from '../../core/database/runtime-db'

import { Ed25519BuildAttestationSigner } from './build-attestation-signer'
import {
    BUILD_SANDBOX_STORE_DEPENDENCY,
    BUILD_SANDBOX_STORE_MANUAL_PATH,
    BuildAttestationInvalid,
    BuildEgressPolicyInvalid,
    BuildJobLeaseLost,
    BuildSandboxDispatchRefused,
    BuildSandboxStoreUnavailable,
    BuildWorkerCapabilityMissing,
    BuildWorkerIsolationViolation,
    BuildWorkerUnavailable,
} from './build-sandbox.errors'
import {
    BuildAttestationSignerPort,
    BuildSandboxClockPort,
    type BuildAttestationSignerShape,
    type BuildSandboxClockShape,
    type BuildSandboxRepositoryShape,
    type BuildJobCancelRecord,
    type BuildJobClaimInput,
    type BuildJobCompleteRecord,
    type BuildJobFailRecord,
    type BuildWorkerClaimInput,
    type BuildWorkerHeartbeatPatch,
} from './build-sandbox.ports'
import { BuildSandboxRepository } from './build-sandbox.repository'
import {
    buildAttestationStatement,
    buildEgressPolicyHash,
    validateBuildEgressPolicy,
} from './build-sandbox.rules'
import { BuildSandboxPool } from './build-sandbox.service'

const IMAGE_DIGEST = `ghcr.io/acme/api@sha256:${'a'.repeat(64)}`
const OTHER_IMAGE_DIGEST = `ghcr.io/acme/web@sha256:${'b'.repeat(64)}`
const EGRESS = {
    allowlist: [{ host: 'github.com', ports: [443] }],
} as const
const NORMALIZED_EGRESS = validateBuildEgressPolicy(EGRESS)
const EGRESS_HASH = buildEgressPolicyHash(NORMALIZED_EGRESS)

function cloneWorker(row: BuildWorkerRow): BuildWorkerRow {
    return {
        ...row,
        capabilities: [...row.capabilities],
        labels: { ...row.labels },
    }
}

function cloneJob(row: BuildSandboxJobRow): BuildSandboxJobRow {
    return {
        ...row,
        payload: { ...row.payload },
        egressPolicy: { ...row.egressPolicy },
        result: row.result === null ? null : { ...row.result },
    }
}

function cloneAttestation(row: BuildAttestationRow): BuildAttestationRow {
    return { ...row, statement: { ...row.statement } }
}

class InMemoryBuildSandboxRepository implements BuildSandboxRepositoryShape {
    readonly workers = new Map<string, BuildWorkerRow>()
    readonly jobs = new Map<string, BuildSandboxJobRow>()
    readonly attestations = new Map<string, BuildAttestationRow>()
    failNextListWorkers = false
    private sequence = 0

    private nextId(): string {
        this.sequence += 1
        return `00000000-0000-4000-8000-${String(this.sequence).padStart(12, '0')}`
    }

    private storeFailure(operation: string, reason: string) {
        return new BuildSandboxStoreUnavailable({
            operation,
            reason,
            dependency: BUILD_SANDBOX_STORE_DEPENDENCY,
            manualPath: BUILD_SANDBOX_STORE_MANUAL_PATH,
        })
    }

    private workerForNode(
        organizationId: string,
        nodeId: string
    ): BuildWorkerRow | null {
        for (const row of this.workers.values()) {
            if (
                row.organizationId === organizationId &&
                row.nodeId === nodeId
            ) {
                return row
            }
        }
        return null
    }

    findWorkerByNode(organizationId: string, nodeId: string) {
        const row = this.workerForNode(organizationId, nodeId)
        return Effect.succeed(row === null ? null : cloneWorker(row))
    }

    findWorkerById(organizationId: string, workerId: string) {
        const row = this.workers.get(workerId)
        return Effect.succeed(
            row !== undefined && row.organizationId === organizationId
                ? cloneWorker(row)
                : null
        )
    }

    listWorkers(organizationId: string) {
        if (this.failNextListWorkers) {
            this.failNextListWorkers = false
            return Effect.fail(
                this.storeFailure('listWorkers', 'simulated store outage')
            )
        }
        return Effect.succeed(
            [...this.workers.values()]
                .filter((row) => row.organizationId === organizationId)
                .map(cloneWorker)
        )
    }

    upsertWorker(values: BuildWorkerInsert) {
        const existing = this.workerForNode(
            values.organizationId,
            values.nodeId
        )
        const now = new Date()
        const createdAt =
            values.createdAt instanceof Date
                ? values.createdAt
                : (existing?.createdAt ?? now)
        const row: BuildWorkerRow = {
            id: existing?.id ?? this.nextId(),
            organizationId: values.organizationId,
            nodeId: values.nodeId,
            memberKind: values.memberKind ?? 'builder',
            displayName: values.displayName ?? null,
            capabilities: [...(values.capabilities ?? [])],
            status: values.status ?? 'offline',
            rootless: values.rootless ?? true,
            buildkitVersion: values.buildkitVersion ?? null,
            endpoint: values.endpoint ?? null,
            labels: { ...(values.labels ?? {}) },
            maxJobs: values.maxJobs ?? 1,
            activeJobs: values.activeJobs ?? 0,
            lastHeartbeatAt: values.lastHeartbeatAt ?? null,
            createdAt,
            updatedAt:
                values.updatedAt instanceof Date ? values.updatedAt : now,
            rowVersion: existing == null ? 1 : existing.rowVersion + 1,
        }
        this.workers.set(row.id, row)
        return Effect.succeed(cloneWorker(row))
    }

    updateWorkerHeartbeat(input: BuildWorkerHeartbeatPatch) {
        const existing = this.workers.get(input.workerId)
        if (
            existing === undefined ||
            existing.organizationId !== input.organizationId ||
            existing.status === 'revoked'
        ) {
            return Effect.succeed(null)
        }
        const row: BuildWorkerRow = {
            ...existing,
            capabilities: [...input.capabilities],
            status: input.status,
            activeJobs: input.activeJobs,
            buildkitVersion: input.buildkitVersion,
            endpoint: input.endpoint,
            labels: { ...input.labels },
            lastHeartbeatAt: input.now,
            updatedAt: input.now,
            rowVersion: existing.rowVersion + 1,
        }
        this.workers.set(row.id, row)
        return Effect.succeed(cloneWorker(row))
    }

    claimWorkerSlot(input: BuildWorkerClaimInput) {
        const existing = this.workers.get(input.workerId)
        if (
            existing === undefined ||
            existing.organizationId !== input.organizationId ||
            existing.status !== 'online' ||
            existing.activeJobs >= existing.maxJobs
        ) {
            return Effect.succeed(null)
        }
        const row: BuildWorkerRow = {
            ...existing,
            activeJobs: existing.activeJobs + 1,
            updatedAt: input.now,
            rowVersion: existing.rowVersion + 1,
        }
        this.workers.set(row.id, row)
        return Effect.succeed(cloneWorker(row))
    }

    releaseWorkerSlot(input: BuildWorkerClaimInput) {
        const existing = this.workers.get(input.workerId)
        if (
            existing === undefined ||
            existing.organizationId !== input.organizationId ||
            existing.activeJobs <= 0
        ) {
            return Effect.succeed(null)
        }
        const row: BuildWorkerRow = {
            ...existing,
            activeJobs: existing.activeJobs - 1,
            updatedAt: input.now,
            rowVersion: existing.rowVersion + 1,
        }
        this.workers.set(row.id, row)
        return Effect.succeed(cloneWorker(row))
    }

    findJobByAttempt(organizationId: string, buildAttemptId: string) {
        for (const row of this.jobs.values()) {
            if (
                row.organizationId === organizationId &&
                row.buildAttemptId === buildAttemptId
            ) {
                return Effect.succeed(cloneJob(row))
            }
        }
        return Effect.succeed(null)
    }

    findJobById(organizationId: string, jobId: string) {
        const row = this.jobs.get(jobId)
        return Effect.succeed(
            row !== undefined && row.organizationId === organizationId
                ? cloneJob(row)
                : null
        )
    }

    insertJob(values: BuildSandboxJobInsert) {
        const existing = [...this.jobs.values()].find(
            (row) =>
                row.organizationId === values.organizationId &&
                row.buildAttemptId === values.buildAttemptId
        )
        if (existing !== undefined) {
            return Effect.fail(
                this.storeFailure('insertJob', 'duplicate build attempt job')
            )
        }
        const now = new Date()
        const row: BuildSandboxJobRow = {
            id: values.id ?? this.nextId(),
            organizationId: values.organizationId,
            buildAttemptId: values.buildAttemptId,
            serviceId: values.serviceId ?? null,
            deploymentId: values.deploymentId ?? null,
            workerId: values.workerId ?? null,
            status: values.status ?? 'queued',
            priority: values.priority ?? 0,
            payload: { ...(values.payload as Record<string, unknown>) },
            egressPolicy: {
                ...(values.egressPolicy as Record<string, unknown>),
            },
            leaseOwner: values.leaseOwner ?? null,
            leaseExpiresAt: values.leaseExpiresAt ?? null,
            attempts: values.attempts ?? 0,
            result: values.result ?? null,
            errorCode: values.errorCode ?? null,
            errorMessage: values.errorMessage ?? null,
            createdAt:
                values.createdAt instanceof Date ? values.createdAt : now,
            updatedAt:
                values.updatedAt instanceof Date ? values.updatedAt : now,
            rowVersion: values.rowVersion ?? 1,
        }
        this.jobs.set(row.id, row)
        return Effect.succeed(cloneJob(row))
    }

    findNextQueuedJob(organizationId: string) {
        const rows = [...this.jobs.values()]
            .filter(
                (row) =>
                    row.organizationId === organizationId &&
                    row.status === 'queued'
            )
            .sort(
                (left, right) =>
                    right.priority - left.priority ||
                    left.createdAt.getTime() - right.createdAt.getTime() ||
                    left.id.localeCompare(right.id)
            )
        const row = rows[0]
        return Effect.succeed(row === undefined ? null : cloneJob(row))
    }

    claimNextQueuedJob(input: BuildJobClaimInput) {
        const row = [...this.jobs.values()]
            .filter(
                (candidate) =>
                    candidate.organizationId === input.organizationId &&
                    candidate.status === 'queued' &&
                    (input.jobId === undefined || candidate.id === input.jobId)
            )
            .sort(
                (left, right) =>
                    right.priority - left.priority ||
                    left.createdAt.getTime() - right.createdAt.getTime() ||
                    left.id.localeCompare(right.id)
            )[0]
        if (row === undefined) return Effect.succeed(null)
        const updated: BuildSandboxJobRow = {
            ...row,
            status: 'dispatched',
            workerId: input.workerId,
            leaseOwner: input.leaseOwner,
            leaseExpiresAt: input.leaseExpiresAt,
            attempts: input.attempt,
            updatedAt: input.now,
            rowVersion: row.rowVersion + 1,
        }
        this.jobs.set(updated.id, updated)
        return Effect.succeed(cloneJob(updated))
    }

    private insertAttestationRow(
        values: BuildAttestationInsert,
        now: Date
    ): BuildAttestationRow | null {
        if (this.attestations.has(values.jobId)) return null
        const row: BuildAttestationRow = {
            id: values.id ?? this.nextId(),
            organizationId: values.organizationId,
            jobId: values.jobId,
            buildAttemptId: values.buildAttemptId,
            statement: { ...(values.statement as Record<string, unknown>) },
            statementHash: values.statementHash,
            signerKeyId: values.signerKeyId,
            signerPublicKey: values.signerPublicKey,
            signature: values.signature,
            verified: values.verified ?? false,
            signedAt: values.signedAt,
            createdAt:
                values.createdAt instanceof Date ? values.createdAt : now,
        }
        this.attestations.set(row.jobId, row)
        return row
    }

    completeJob(input: BuildJobCompleteRecord) {
        const row = this.jobs.get(input.jobId)
        if (
            row === undefined ||
            row.organizationId !== input.organizationId ||
            row.status === 'succeeded' ||
            row.status === 'failed' ||
            row.status === 'cancelled'
        ) {
            return Effect.succeed(null)
        }
        // The service already checked lease ownership; fake keeps the same fence.
        if (row.leaseOwner !== input.leaseOwner) return Effect.succeed(null)
        const attestation = this.insertAttestationRow(
            {
                ...input.attestation,
                organizationId: input.organizationId,
                jobId: input.jobId,
            },
            input.now
        )
        if (attestation === null) {
            return Effect.fail(
                this.storeFailure(
                    'completeJob',
                    'duplicate attestation row for job'
                )
            )
        }
        const updated: BuildSandboxJobRow = {
            ...row,
            status: 'succeeded',
            result: { ...input.result },
            errorCode: null,
            errorMessage: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: input.now,
            rowVersion: row.rowVersion + 1,
        }
        this.jobs.set(updated.id, updated)
        return Effect.succeed(cloneJob(updated))
    }

    failJob(input: BuildJobFailRecord) {
        const row = this.jobs.get(input.jobId)
        if (
            row === undefined ||
            row.organizationId !== input.organizationId ||
            row.leaseOwner !== input.leaseOwner ||
            !['dispatched', 'running'].includes(row.status)
        ) {
            return Effect.succeed(null)
        }
        const updated: BuildSandboxJobRow = {
            ...row,
            status: 'failed',
            errorCode: input.errorCode,
            errorMessage: input.errorMessage,
            result: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: input.now,
            rowVersion: row.rowVersion + 1,
        }
        this.jobs.set(updated.id, updated)
        return Effect.succeed(cloneJob(updated))
    }

    cancelJob(input: BuildJobCancelRecord) {
        const row = this.jobs.get(input.jobId)
        if (
            row === undefined ||
            row.organizationId !== input.organizationId ||
            !['queued', 'dispatched', 'running'].includes(row.status)
        ) {
            return Effect.succeed(null)
        }
        const updated: BuildSandboxJobRow = {
            ...row,
            status: 'cancelled',
            errorCode: 'cancelled',
            errorMessage: input.reason,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: input.now,
            rowVersion: row.rowVersion + 1,
        }
        this.jobs.set(updated.id, updated)
        return Effect.succeed(cloneJob(updated))
    }

    createAttestation(values: BuildAttestationInsert) {
        const row = this.insertAttestationRow(values, new Date())
        if (row === null) {
            return Effect.fail(
                this.storeFailure(
                    'createAttestation',
                    'duplicate attestation row for job'
                )
            )
        }
        return Effect.succeed(cloneAttestation(row))
    }

    getAttestationByJob(organizationId: string, jobId: string) {
        const row = this.attestations.get(jobId)
        return Effect.succeed(
            row !== undefined && row.organizationId === organizationId
                ? cloneAttestation(row)
                : null
        )
    }
}

const KEY_PAIR = generateKeyPairSync('ed25519')
const PRIVATE_KEY_PEM = KEY_PAIR.privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString()
const PUBLIC_KEY_PEM = KEY_PAIR.publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString()

function makeHarness() {
    const repo = new InMemoryBuildSandboxRepository()
    let now = new Date('2026-12-16T10:00:00.000Z')
    const clock: BuildSandboxClockShape = {
        now: () => Effect.sync(() => now),
    }
    const signer: BuildAttestationSignerShape =
        new Ed25519BuildAttestationSigner({
            signerKeyId: 'builder-key-1',
            privateKeyPem: PRIVATE_KEY_PEM,
            publicKeyPem: PUBLIC_KEY_PEM,
        })
    const service = new BuildSandboxPool.live()
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(BuildSandboxRepository, repo as never),
                Effect.provideService(BuildSandboxClockPort, clock as never),
                Effect.provideService(
                    BuildAttestationSignerPort,
                    signer as never
                ),
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never)
            ) as Effect.Effect<A, E, never>
        )
    return {
        repo,
        service,
        signer,
        run,
        now: () => now,
        setNow: (date: Date) => {
            now = date
        },
    }
}

type Harness = ReturnType<typeof makeHarness>

async function registered(
    h: Harness,
    over: Partial<{
        organizationId: string
        nodeId: string
        capabilities: readonly string[]
        status: 'online' | 'offline'
        labels: Record<string, string>
        maxJobs: number
    }> = {}
) {
    return h.run(
        h.service.registerBuilder({
            organizationId: over.organizationId ?? 'org-a',
            memberKind: 'builder',
            nodeId: over.nodeId ?? 'builder-node-1',
            capabilities: over.capabilities ?? [
                'buildkit-rootless',
                'attestation-sign',
            ],
            status: over.status ?? 'online',
            endpoint: 'unix:///run/deployer-builder/worker-1.sock',
            labels: over.labels ?? { 'deployer.region': 'eu-1' },
            maxJobs: over.maxJobs ?? 2,
        })
    )
}

async function enqueued(
    h: Harness,
    over: Partial<{
        organizationId: string
        buildAttemptId: string
        payload: Record<string, unknown>
        egressPolicy: typeof EGRESS
        priority: number
    }> = {}
) {
    return h.run(
        h.service.enqueueJob({
            organizationId: over.organizationId ?? 'org-a',
            buildAttemptId: over.buildAttemptId ?? 'attempt-1',
            priority: over.priority ?? 0,
            payload: over.payload ?? {
                imageDigest: IMAGE_DIGEST,
                sourceDigest: 'git:abc123',
            },
            egressPolicy: over.egressPolicy ?? EGRESS,
        })
    )
}

async function dispatched(
    h: Harness,
    leaseOwner = 'lease-1',
    organizationId = 'org-a'
) {
    const result = await h.run(
        h.service.dispatchNext(leaseOwner, h.now(), 60_000, {
            organizationId,
            requiredCapabilities: ['buildkit-rootless', 'attestation-sign'],
            region: 'eu-1',
        })
    )
    if (result === null) throw new Error('expected a dispatched build job')
    return result
}

async function signedAttestation(
    h: Harness,
    input: {
        readonly job: BuildSandboxJobRow
        readonly worker: BuildWorkerRow
        readonly buildAttemptId?: string
        readonly jobId?: string
        readonly workerNodeId?: string
        readonly imageDigest?: string
        readonly sourceDigest?: string
        readonly egressPolicyHash?: string
    }
) {
    const statement = buildAttestationStatement({
        buildAttemptId: input.buildAttemptId ?? input.job.buildAttemptId,
        jobId: input.jobId ?? input.job.id,
        workerNodeId: input.workerNodeId ?? input.worker.nodeId,
        imageDigest: input.imageDigest ?? IMAGE_DIGEST,
        sourceDigest: input.sourceDigest ?? 'git:abc123',
        builderVersion: 'buildkit:v0.16.0',
        startedAt: '2026-12-16T10:00:00.000Z',
        finishedAt: '2026-12-16T10:00:30.000Z',
        egressPolicyHash: input.egressPolicyHash ?? EGRESS_HASH,
    })
    return Effect.runPromise(h.signer.sign(statement))
}

describe('BuildSandboxPool register/heartbeat', () => {
    it('registers a rootless builder and persists heartbeat state', async () => {
        const h = makeHarness()
        const worker = await registered(h)
        expect(worker).toMatchObject({
            organizationId: 'org-a',
            nodeId: 'builder-node-1',
            memberKind: 'builder',
            status: 'online',
            rootless: true,
            maxJobs: 2,
            labels: { 'deployer.region': 'eu-1' },
        })
        expect(worker.capabilities).toEqual([
            'attestation-sign',
            'buildkit-rootless',
        ])
        expect(worker.lastHeartbeatAt?.toISOString()).toBe(
            '2026-12-16T10:00:00.000Z'
        )

        h.setNow(new Date('2026-12-16T10:01:00.000Z'))
        const beat = await h.run(
            h.service.heartbeat(worker.id, {
                organizationId: 'org-a',
                capabilities: ['buildkit-rootless', 'sbom'],
                status: 'draining',
                activeJobs: 1,
            })
        )
        expect(beat.status).toBe('draining')
        expect(beat.activeJobs).toBe(1)
        expect(beat.capabilities).toEqual(['buildkit-rootless', 'sbom'])
        expect(beat.lastHeartbeatAt?.toISOString()).toBe(
            '2026-12-16T10:01:00.000Z'
        )
    })

    it('refuses isolation violations, wrong member kinds and missing rootless capability', async () => {
        const h = makeHarness()
        const base = {
            organizationId: 'org-a',
            nodeId: 'builder-node-1',
            memberKind: 'builder',
            capabilities: ['buildkit-rootless'],
            status: 'online' as const,
        }
        for (const bad of [
            { ...base, platformSecret: 'secret' },
            { ...base, dockerSocket: '/var/run/docker.sock' },
            { ...base, credentials: { token: 'x' } },
            {
                ...base,
                endpoint: 'unix:///run/deployer-node/admin.sock',
            },
            { ...base, rootless: false },
            { ...base, memberKind: 'control' },
            { ...base, capabilities: ['sbom'] },
        ]) {
            await expect(
                h.run(h.service.registerBuilder(bad as never)),
                JSON.stringify(bad).slice(0, 100)
            ).rejects.toBeInstanceOf(
                bad.capabilities?.[0] === 'sbom'
                    ? BuildWorkerCapabilityMissing
                    : BuildWorkerIsolationViolation
            )
        }
        expect(h.repo.workers.size).toBe(0)
        const registeredWorker = await registered(h)
        await expect(
            h.run(
                h.service.heartbeat(registeredWorker.id, {
                    organizationId: 'org-a',
                    status: 'revoked' as never,
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerIsolationViolation)
        await expect(
            h.run(
                h.service.heartbeat('missing-worker', {
                    organizationId: 'org-a',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerUnavailable)
        await expect(
            h.run(
                h.service.heartbeat(registeredWorker.id, {
                    organizationId: 'org-b',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerUnavailable)
    })
})

describe('BuildSandboxPool enqueue and dispatch', () => {
    it('enqueues idempotently by build attempt and validates egress and payload', async () => {
        const h = makeHarness()
        const first = await enqueued(h)
        expect(first.status).toBe('queued')
        expect(first.priority).toBe(0)
        expect(first.egressPolicy).toMatchObject({
            mode: 'allowlist',
            allowlist: [{ host: 'github.com', ports: [443], protocol: 'tcp' }],
        })
        h.setNow(new Date('2026-12-16T10:00:05.000Z'))
        const second = await enqueued(h, {
            payload: { imageDigest: OTHER_IMAGE_DIGEST },
        })
        expect(second.id).toBe(first.id)
        expect(second.payload.imageDigest).toBe(IMAGE_DIGEST)
        expect(h.repo.jobs.size).toBe(1)

        await expect(
            enqueued(h, {
                buildAttemptId: 'attempt-2',
                egressPolicy: {
                    allowlist: [{ host: '169.254.169.254', ports: [80] }],
                } as never,
            })
        ).rejects.toBeInstanceOf(BuildEgressPolicyInvalid)
        await expect(
            enqueued(h, {
                buildAttemptId: 'attempt-3',
                payload: { dockerSocket: '/var/run/docker.sock' },
            })
        ).rejects.toBeInstanceOf(BuildWorkerIsolationViolation)
        expect(h.repo.jobs.size).toBe(1)
    })

    it('dispatches the next queued job to the least-loaded eligible worker with a lease', async () => {
        const h = makeHarness()
        const busy = await registered(h, {
            nodeId: 'builder-node-busy',
            maxJobs: 2,
        })
        await h.run(
            h.service.heartbeat(busy.id, {
                organizationId: 'org-a',
                activeJobs: 1,
            })
        )
        const free = await registered(h, { nodeId: 'builder-node-free' })
        const first = await enqueued(h, {
            buildAttemptId: 'attempt-low',
            priority: 0,
        })
        await enqueued(h, { buildAttemptId: 'attempt-high', priority: 10 })

        const result = await dispatched(h)
        expect(result.worker.id).toBe(free.id)
        expect(result.job.id).not.toBe(first.id)
        expect(result.job).toMatchObject({
            status: 'dispatched',
            workerId: free.id,
            leaseOwner: 'lease-1',
            attempts: 1,
        })
        expect(result.job.leaseExpiresAt?.toISOString()).toBe(
            '2026-12-16T10:01:00.000Z'
        )
        expect(result.worker.activeJobs).toBe(1)
        expect(h.repo.workers.get(free.id)?.activeJobs).toBe(1)
        expect(h.repo.workers.get(busy.id)?.activeJobs).toBe(1)
    })

    it('refuses when no eligible worker exists, keeps the queued job and supports null when empty', async () => {
        const h = makeHarness()
        expect(
            await h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-a',
                })
            )
        ).toBeNull()

        const job = await enqueued(h)
        await expect(
            h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-a',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerUnavailable)
        expect(h.repo.jobs.get(job.id)?.status).toBe('queued')

        const offline = await registered(h, { status: 'offline' })
        expect(offline.status).toBe('offline')
        await expect(
            h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-a',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerUnavailable)

        const lowCapability = await registered(h, {
            nodeId: 'builder-node-low',
            status: 'online',
            capabilities: ['buildkit-rootless'],
            labels: { 'deployer.region': 'eu-1' },
        })
        await expect(
            h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-a',
                    requiredCapabilities: [
                        'buildkit-rootless',
                        'attestation-sign',
                    ],
                    region: 'eu-1',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerCapabilityMissing)

        const full = await registered(h, {
            nodeId: 'builder-node-full',
            status: 'online',
            maxJobs: 1,
        })
        await h.run(
            h.service.heartbeat(full.id, {
                organizationId: 'org-a',
                activeJobs: 1,
            })
        )
        // only that worker can satisfy region/caps; it is full and lowCapability doesn't have attestation-sign.
        await expect(
            h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-a',
                    requiredCapabilities: [
                        'buildkit-rootless',
                        'attestation-sign',
                    ],
                    region: 'eu-1',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerUnavailable)

        h.repo.failNextListWorkers = true
        await expect(
            h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-a',
                })
            )
        ).rejects.toBeInstanceOf(BuildSandboxStoreUnavailable)
        expect(lowCapability.status).toBe('online')
    })

    it('isolates tenants on dispatch and never claims another organization job', async () => {
        const h = makeHarness()
        await registered(h, { organizationId: 'org-a' })
        const otherJob = await enqueued(h, {
            organizationId: 'org-b',
            buildAttemptId: 'other-attempt',
        })
        await expect(
            h.run(
                h.service.dispatchNext('lease-1', h.now(), 60_000, {
                    organizationId: 'org-b',
                })
            )
        ).rejects.toBeInstanceOf(BuildWorkerUnavailable)
        expect(h.repo.jobs.get(otherJob.id)?.status).toBe('queued')

        await enqueued(h)
        const result = await dispatched(h, 'lease-1', 'org-a')
        expect(result.job.organizationId).toBe('org-a')
        expect(result.job.id).not.toBe(otherJob.id)
    })
})

describe('BuildSandboxPool completion, attestation and lease fencing', () => {
    it('completes a leased job with a real Ed25519 attestation and persists verified attestation', async () => {
        const h = makeHarness()
        await registered(h)
        const job = await enqueued(h)
        const { worker } = await dispatched(h)
        const signed = await signedAttestation(h, { job, worker })
        const result = await h.run(
            h.service.completeJob({
                organizationId: 'org-a',
                jobId: job.id,
                leaseOwner: 'lease-1',
                attestation: {
                    statement: signed.statement,
                    statementHash: signed.statementHash,
                    signerKeyId: signed.signerKeyId,
                    signerPublicKey: signed.signerPublicKey,
                    signature: signed.signature,
                    signedAt: signed.signedAt,
                },
                imageDigest: IMAGE_DIGEST,
                sourceDigest: 'git:abc123',
                result: { imageDigest: IMAGE_DIGEST },
            })
        )
        expect(result.job.status).toBe('succeeded')
        expect(result.job.result).toEqual({ imageDigest: IMAGE_DIGEST })
        expect(result.attestation).toMatchObject({
            organizationId: 'org-a',
            jobId: job.id,
            buildAttemptId: 'attempt-1',
            statementHash: signed.statementHash,
            signerKeyId: 'builder-key-1',
            verified: true,
        })
        expect(result.attestation.statement).toMatchObject({
            jobId: job.id,
            imageDigest: IMAGE_DIGEST,
            workerNodeId: 'builder-node-1',
            egressPolicyHash: EGRESS_HASH,
        })
        expect(h.repo.workers.get(worker.id)?.activeJobs).toBe(0)
    })

    it('refuses tampered, mismatched, unsigned and lease-lost completions without persisting', async () => {
        const h = makeHarness()
        await registered(h)
        const job = await enqueued(h)
        const { worker } = await dispatched(h)
        const signed = await signedAttestation(h, { job, worker })
        const submission = {
            statement: signed.statement,
            statementHash: signed.statementHash,
            signerKeyId: signed.signerKeyId,
            signerPublicKey: signed.signerPublicKey,
            signature: signed.signature,
            signedAt: signed.signedAt,
        }

        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-a',
                    jobId: job.id,
                    leaseOwner: 'wrong-owner',
                    attestation: submission,
                })
            )
        ).rejects.toBeInstanceOf(BuildJobLeaseLost)

        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-b',
                    jobId: job.id,
                    leaseOwner: 'lease-1',
                    attestation: submission,
                })
            )
        ).rejects.toBeInstanceOf(BuildJobLeaseLost)

        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-a',
                    jobId: job.id,
                    leaseOwner: 'lease-1',
                    attestation: {
                        ...submission,
                        statement: {
                            ...submission.statement,
                            builderVersion: 'tampered',
                        },
                    },
                })
            )
        ).rejects.toBeInstanceOf(BuildAttestationInvalid)

        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-a',
                    jobId: job.id,
                    leaseOwner: 'lease-1',
                    attestation: {
                        ...submission,
                        signature: submission.signature.slice(0, -2) + 'AA',
                    },
                })
            )
        ).rejects.toBeInstanceOf(BuildAttestationInvalid)

        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-a',
                    jobId: job.id,
                    leaseOwner: 'lease-1',
                    attestation: {
                        ...submission,
                        statement: {
                            ...submission.statement,
                            imageDigest: OTHER_IMAGE_DIGEST,
                        },
                    },
                })
            )
        ).rejects.toBeInstanceOf(BuildAttestationInvalid)

        const mismatched = await signedAttestation(h, {
            job,
            worker,
            workerNodeId: 'different-node',
        })
        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-a',
                    jobId: job.id,
                    leaseOwner: 'lease-1',
                    attestation: {
                        statement: mismatched.statement,
                        statementHash: mismatched.statementHash,
                        signerKeyId: mismatched.signerKeyId,
                        signerPublicKey: mismatched.signerPublicKey,
                        signature: mismatched.signature,
                        signedAt: mismatched.signedAt,
                    },
                })
            )
        ).rejects.toBeInstanceOf(BuildAttestationInvalid)

        expect(h.repo.attestations.size).toBe(0)
        expect(h.repo.jobs.get(job.id)?.status).toBe('dispatched')

        h.setNow(new Date('2026-12-16T10:02:00.000Z'))
        await expect(
            h.run(
                h.service.completeJob({
                    organizationId: 'org-a',
                    jobId: job.id,
                    leaseOwner: 'lease-1',
                    attestation: submission,
                })
            )
        ).rejects.toBeInstanceOf(BuildJobLeaseLost)
        expect(h.repo.attestations.size).toBe(0)
    })

    it('fails and cancels leased jobs with lease fencing and slot release', async () => {
        const h = makeHarness()
        await registered(h)
        const job = await enqueued(h)
        const { worker } = await dispatched(h)
        const failed = await h.run(
            h.service.failJob({
                organizationId: 'org-a',
                jobId: job.id,
                leaseOwner: 'lease-1',
                errorCode: 'build_failed',
                errorMessage: 'compile failed',
            })
        )
        expect(failed).toMatchObject({
            status: 'failed',
            errorCode: 'build_failed',
            errorMessage: 'compile failed',
            leaseOwner: null,
        })
        expect(h.repo.workers.get(worker.id)?.activeJobs).toBe(0)

        const queued = await enqueued(h, { buildAttemptId: 'attempt-cancel' })
        const cancelled = await h.run(
            h.service.cancelJob({
                organizationId: 'org-a',
                jobId: queued.id,
                reason: 'operator cancelled',
            })
        )
        expect(cancelled).toMatchObject({
            status: 'cancelled',
            errorCode: 'cancelled',
            errorMessage: 'operator cancelled',
        })
        await expect(
            h.run(
                h.service.cancelJob({
                    organizationId: 'org-a',
                    jobId: queued.id,
                    reason: 'again',
                })
            )
        ).rejects.toBeInstanceOf(BuildSandboxDispatchRefused)
    })
})
