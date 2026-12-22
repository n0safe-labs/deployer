import { describe, expect, it } from 'vitest'

import {
    buildWorkerContract,
    buildWorkerJobExecContract,
    buildWorkerJobSpecSchema,
} from './build-worker'

const spec = {
    jobId: '11111111-1111-4111-8111-111111111111',
    buildAttemptId: 'attempt-1',
    organizationId: 'org-a',
    nodeId: 'builder-node-1',
    leaseOwner: 'lease-1',
    attempt: 1,
    leaseExpiresAt: '2026-12-16T10:01:00.000Z',
    imageDigest: `ghcr.io/acme/buildkit@sha256:${'a'.repeat(64)}`,
    egressPolicy: {
        allowlist: [{ host: 'github.com', ports: [443] }],
    },
    payload: { context: 'repo' },
} as const

describe('node-agent build-worker wire contract', () => {
    it('mounts exec and heartbeat procedures', () => {
        expect(Object.keys(buildWorkerContract).sort()).toEqual([
            'exec',
            'heartbeat',
        ])
        const meta = (
            buildWorkerJobExecContract as unknown as {
                '~orpc': {
                    meta: { '~openapi': { method: string; path: string } }
                }
            }
        )['~orpc'].meta['~openapi']
        expect(meta).toMatchObject({
            method: 'POST',
            path: '/build-worker/job/exec',
        })
    })

    it('bounds the job spec and refuses control credentials, sockets and wildcard egress', () => {
        expect(buildWorkerJobSpecSchema.safeParse(spec).success).toBe(true)
        for (const forbidden of [
            { dockerSocket: '/var/run/docker.sock' },
            { dockerHost: 'unix:///var/run/docker.sock' },
            { databaseUrl: 'postgres://control' },
            { platformSecret: 'secret' },
            { joinToken: 'join-token' },
            { workerToken: 'token' },
            { controlCredentials: { token: 'x' } },
            { credentials: { token: 'x' } },
            {
                egressPolicy: {
                    allowlist: [{ host: '*', ports: [443] }],
                },
            },
            {
                egressPolicy: {
                    allowlist: [{ host: '169.254.169.254', ports: [80] }],
                },
            },
            {
                payload: { dockerSocket: '/var/run/docker.sock' },
            },
            { imageDigest: 'ghcr.io/acme/buildkit:latest' },
            { attempt: 0 },
            { attempt: 6 },
        ]) {
            expect(
                buildWorkerJobSpecSchema.safeParse({
                    ...spec,
                    ...forbidden,
                }).success,
                JSON.stringify(forbidden)
            ).toBe(false)
        }
    })
})
