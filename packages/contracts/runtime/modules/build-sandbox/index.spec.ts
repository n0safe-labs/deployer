import { describe, expect, it } from 'vitest'

import {
    BUILD_SANDBOX_ATTESTATION_TYPE,
    BUILD_SANDBOX_MAX_EGRESS_ENTRIES,
    BUILD_SANDBOX_MAX_PAYLOAD_BYTES,
    buildAttestationSchema,
    buildAttestationStatementSchema,
    buildAttestationSubmissionSchema,
    buildEgressPolicySchema,
    buildSandboxContract,
    buildSandboxPayloadSchema,
    buildWorkerSchema,
    cancelBuildJobInputSchema,
    completeBuildJobInputSchema,
    dispatchNextInputSchema,
    enqueueBuildJobInputSchema,
    failBuildJobInputSchema,
    heartbeatWorkerInputSchema,
    registerBuilderInputSchema,
} from './index'

const IMAGE_DIGEST = `ghcr.io/acme/api@sha256:${'a'.repeat(64)}`
const OTHER_IMAGE_DIGEST = `ghcr.io/acme/web@sha256:${'b'.repeat(64)}`
const STATEMENT_HASH = 'c'.repeat(64)
const JOB_ID = '11111111-1111-4111-8111-111111111111'
const WORKER_ID = '22222222-2222-4222-8222-222222222222'

const statement = {
    type: BUILD_SANDBOX_ATTESTATION_TYPE,
    buildAttemptId: 'attempt-1',
    jobId: JOB_ID,
    workerNodeId: 'builder-node-1',
    imageDigest: IMAGE_DIGEST,
    sourceDigest: 'git:abc123',
    builderVersion: 'buildkit:v0.16.0',
    startedAt: '2026-12-16T10:00:00.000Z',
    finishedAt: '2026-12-16T10:01:00.000Z',
    egressPolicyHash: 'd'.repeat(64),
} as const

const registration = {
    nodeId: 'builder-node-1',
    memberKind: 'builder',
    capabilities: ['buildkit-rootless', 'attestation-sign'],
    endpoint: 'unix:///run/deployer-builder/worker-1.sock',
    labels: { 'deployer.region': 'eu-1' },
    maxJobs: 2,
    rootless: true,
} as const

const registerShapeKeys = Object.keys(
    (registerBuilderInputSchema as unknown as { shape: object }).shape
)

describe('runtime build sandbox contract', () => {
    it('mounts the sandbox procedures on one router', () => {
        expect(Object.keys(buildSandboxContract).sort()).toEqual(
            [
                'registerBuilder',
                'heartbeat',
                'enqueueJob',
                'dispatchNext',
                'completeJob',
                'failJob',
                'cancelJob',
            ].sort()
        )
        const meta = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta: { '~openapi': { method: string; path: string } }
                    }
                }
            )['~orpc'].meta['~openapi']
        const routerProcedure = (
            buildSandboxContract as unknown as Record<string, unknown>
        ).registerBuilder
        expect(meta(routerProcedure)).toMatchObject({ method: 'POST' })
    })

    it('requires a builder member kind and rejects control credentials, sockets and caller tenant ids', () => {
        expect(registerBuilderInputSchema.safeParse(registration).success).toBe(
            true
        )
        for (const forbidden of [
            { organizationId: 'org-1' },
            { controlCredentials: { token: 'x' } },
            { dockerSocket: '/var/run/docker.sock' },
            { dockerHost: 'unix:///var/run/docker.sock' },
            { databaseUrl: 'postgres://control' },
            { platformSecret: 'secret' },
            { joinToken: 'join' },
            { workerToken: 'token' },
            { credentials: { token: 'x' } },
            { rootless: false },
            { memberKind: 'control' },
        ]) {
            expect(
                registerBuilderInputSchema.safeParse({
                    ...registration,
                    ...forbidden,
                }).success,
                JSON.stringify(forbidden)
            ).toBe(false)
        }
        expect(
            registerBuilderInputSchema.safeParse({
                ...registration,
                nodeId: 'bad node id',
            }).success
        ).toBe(false)
        expect(
            registerBuilderInputSchema.safeParse({
                ...registration,
                capabilities: ['unknown-capability'],
            }).success
        ).toBe(false)
        expect(
            registerBuilderInputSchema.safeParse({
                ...registration,
                capabilities: Array.from(
                    { length: 17 },
                    () => 'buildkit-rootless'
                ),
            }).success
        ).toBe(false)
        expect(
            registerBuilderInputSchema.safeParse({
                ...registration,
                endpoint: 'unix:///run/deployer-node/admin.sock',
            }).success
        ).toBe(false)
        expect(
            registerBuilderInputSchema.safeParse({
                ...registration,
                maxJobs: 65,
            }).success
        ).toBe(false)
    })

    it('forbids caller tenant/secret fields on heartbeat, enqueue, dispatch, complete, fail and cancel', () => {
        expect(heartbeatWorkerInputSchema.safeParse({}).success).toBe(true)
        expect(
            heartbeatWorkerInputSchema.safeParse({
                status: 'online',
                organizationId: 'org-1',
            }).success
        ).toBe(false)
        expect(
            heartbeatWorkerInputSchema.safeParse({ status: 'revoked' }).success
        ).toBe(false)
        expect(
            heartbeatWorkerInputSchema.safeParse({ activeJobs: 65 }).success
        ).toBe(false)

        const enqueue = {
            buildAttemptId: 'attempt-1',
            payload: { imageDigest: IMAGE_DIGEST },
            egressPolicy: {
                allowlist: [{ host: 'github.com', ports: [443] }],
            },
        }
        expect(enqueueBuildJobInputSchema.safeParse(enqueue).success).toBe(true)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                organizationId: 'org-1',
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                payload: { organizationId: 'org-1' },
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                payload: { dockerSocket: '/var/run/docker.sock' },
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                egressPolicy: {
                    allowlist: [{ host: '*', ports: [443] }],
                },
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                egressPolicy: {
                    allowlist: [{ host: '169.254.169.254', ports: [80] }],
                },
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                egressPolicy: {
                    allowlist: [{ cidr: '0.0.0.0/0', ports: [443] }],
                },
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                egressPolicy: {
                    allowlist: Array.from(
                        { length: BUILD_SANDBOX_MAX_EGRESS_ENTRIES + 1 },
                        (_, index) => ({
                            host: `registry-${String(index)}.example.com`,
                            ports: [443],
                        })
                    ),
                },
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                priority: 1001,
            }).success
        ).toBe(false)
        expect(
            enqueueBuildJobInputSchema.safeParse({
                ...enqueue,
                payload: {
                    blob: 'x'.repeat(BUILD_SANDBOX_MAX_PAYLOAD_BYTES + 1),
                },
            }).success
        ).toBe(false)

        expect(
            dispatchNextInputSchema.safeParse({
                leaseOwner: 'dispatcher-1',
                leaseMs: 60_000,
                requiredCapabilities: ['buildkit-rootless'],
            }).success
        ).toBe(true)
        expect(
            dispatchNextInputSchema.safeParse({
                leaseOwner: 'dispatcher-1',
                leaseMs: 60_000,
                organizationId: 'org-1',
            }).success
        ).toBe(false)
        expect(
            dispatchNextInputSchema.safeParse({
                leaseOwner: 'dispatcher-1',
                leaseMs: 999,
            }).success
        ).toBe(false)
        expect(
            dispatchNextInputSchema.safeParse({
                leaseOwner: 'dispatcher-1',
                leaseMs: 60_000,
                requiredCapabilities: ['not-a-capability'],
            }).success
        ).toBe(false)

        expect(
            completeBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                leaseOwner: 'dispatcher-1',
                attestation: {
                    statement,
                    statementHash: STATEMENT_HASH,
                    signerKeyId: 'builder-key-1',
                    signerPublicKey: 'public-key',
                    signature: 'signature',
                    signedAt: '2026-12-16T10:01:01.000Z',
                },
            }).success
        ).toBe(true)
        expect(
            completeBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                leaseOwner: 'dispatcher-1',
                organizationId: 'org-1',
                attestation: {
                    statement,
                    statementHash: STATEMENT_HASH,
                    signerKeyId: 'builder-key-1',
                    signerPublicKey: 'public-key',
                    signature: 'signature',
                    signedAt: '2026-12-16T10:01:01.000Z',
                },
            }).success
        ).toBe(false)
        expect(
            completeBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                leaseOwner: 'dispatcher-1',
                attestation: {
                    statement,
                    statementHash: STATEMENT_HASH,
                    signerKeyId: 'builder-key-1',
                    signerPublicKey: 'public-key',
                    signature: 'signature',
                    signedAt: '2026-12-16T10:01:01.000Z',
                    verified: true,
                },
            }).success
        ).toBe(false)
        expect(
            completeBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                leaseOwner: 'dispatcher-1',
                result: { token: 'secret' },
                attestation: {
                    statement,
                    statementHash: STATEMENT_HASH,
                    signerKeyId: 'builder-key-1',
                    signerPublicKey: 'public-key',
                    signature: 'signature',
                    signedAt: '2026-12-16T10:01:01.000Z',
                },
            }).success
        ).toBe(false)

        expect(
            failBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                leaseOwner: 'dispatcher-1',
                errorCode: 'build_failed',
                errorMessage: 'compile failed',
            }).success
        ).toBe(true)
        expect(
            failBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                leaseOwner: 'dispatcher-1',
                errorCode: 'build_failed',
                errorMessage: 'compile failed',
                organizationId: 'org-1',
            }).success
        ).toBe(false)
        expect(
            cancelBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                reason: 'operator cancelled',
            }).success
        ).toBe(true)
        expect(
            cancelBuildJobInputSchema.safeParse({
                jobId: JOB_ID,
                reason: 'operator cancelled',
                organizationId: 'org-1',
            }).success
        ).toBe(false)
    })

    it('pins egress and attestation bounds', () => {
        expect(
            buildEgressPolicySchema.safeParse({
                allowlist: [
                    { host: 'github.com', ports: [443] },
                    { cidr: '203.0.113.0/24', port: 443, protocol: 'tcp' },
                ],
            }).success
        ).toBe(true)
        expect(
            buildEgressPolicySchema.safeParse({
                allowlist: [{ host: 'github.com', cidr: '203.0.113.0/24' }],
            }).success
        ).toBe(false)
        expect(
            buildEgressPolicySchema.safeParse({
                allowlist: [{ host: 'localhost', ports: [443] }],
            }).success
        ).toBe(false)
        expect(
            buildAttestationStatementSchema.safeParse({
                ...statement,
                imageDigest: 'ghcr.io/acme/api:latest',
            }).success
        ).toBe(false)
        expect(
            buildAttestationStatementSchema.safeParse({
                ...statement,
                finishedAt: '2026-12-16T09:59:00.000Z',
            }).success
        ).toBe(false)
        expect(
            buildAttestationSubmissionSchema.safeParse({
                statement,
                statementHash: 'not-hex',
                signerKeyId: 'builder-key-1',
                signerPublicKey: 'public-key',
                signature: 'signature',
                signedAt: '2026-12-16T10:01:01.000Z',
            }).success
        ).toBe(false)
        expect(
            buildSandboxPayloadSchema.safeParse({
                imageDigest: OTHER_IMAGE_DIGEST,
            }).success
        ).toBe(true)
    })

    it('keeps secrets out of worker and attestation output schemas', () => {
        const workerKeys = Object.keys(
            (buildWorkerSchema as unknown as { shape: object }).shape
        )
        for (const secret of [
            'workerToken',
            'token',
            'privateKey',
            'credentials',
            'controlCredentials',
            'dockerSocket',
        ]) {
            expect(workerKeys).not.toContain(secret)
        }
        const attestationKeys = Object.keys(
            (buildAttestationSchema as unknown as { shape: object }).shape
        )
        for (const secret of [
            'privateKey',
            'token',
            'workerToken',
            'credentials',
            'verifiedByCaller',
        ]) {
            expect(attestationKeys).not.toContain(secret)
        }
        expect(registerShapeKeys).not.toContain('organizationId')
        expect(registerShapeKeys).not.toContain('workerToken')
    })
})
