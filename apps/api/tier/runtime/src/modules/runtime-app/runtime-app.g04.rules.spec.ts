import { describe, expect, it } from 'vitest'

import {
    buildHardenedProcessSpec,
    computeScheduleNextRunAt,
    decodeJobsCursor,
    decodeProcessLogCursor,
    encodeJobsCursor,
    encodeProcessLogCursor,
    ownershipLabelsFor,
    processIdentityFromClaims,
    resolveDeploymentImage,
    selectOrphanProcessContainers,
    taskAllowlistFor,
    taskCommandAllowed,
    validateScheduleSpec,
    type RuntimeAppProcessRecord,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    G04_TEST_IMAGE_DIGEST,
    testClaims,
} from './runtime-app.g04.test-helpers'

const claims = testClaims()

function processRow(
    overrides: Partial<RuntimeAppProcessRecord> = {}
): RuntimeAppProcessRecord {
    const now = new Date('2026-01-01T00:00:00.000Z')
    const labels = ownershipLabelsFor(processIdentityFromClaims(claims))
    return {
        id: '00000000-0000-4000-8000-000000000001',
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        nodeId: claims.node,
        name: 'worker',
        image: 'registry.example/app',
        imageDigest: G04_TEST_IMAGE_DIGEST,
        command: ['node', 'worker.js'],
        spec: buildHardenedProcessSpec({
            claims,
            name: 'worker',
            image: G04_TEST_IMAGE,
            command: ['node', 'worker.js'],
        }),
        ownershipLabels: labels,
        status: 'running',
        containerId: 'c1',
        exitCode: null,
        restartCount: 0,
        pidsLimit: 256,
        memoryBytes: 536870912,
        nanoCpus: 1_000_000_000,
        diskBytes: 1_073_741_824,
        logConfig: { driver: 'json-file', maxSize: '10m', maxFile: 3 },
        lastError: null,
        stoppedAt: null,
        expiresAt: new Date('2026-01-01T01:00:00.000Z'),
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

describe('G04 hardened process spec rules', () => {
    it('builds a digest-only hardened spec with workload network and labels', () => {
        const spec = buildHardenedProcessSpec({
            claims,
            name: 'worker',
            image: G04_TEST_IMAGE,
            command: ['node', 'worker.js'],
            env: { NODE_ENV: 'production' },
        })
        expect(spec.Image).toBe(G04_TEST_IMAGE)
        expect(spec.User).toBe('1000:1000')
        expect(spec.HostConfig.CapDrop).toEqual(['ALL'])
        expect(spec.HostConfig.SecurityOpt).toEqual(['no-new-privileges=true'])
        expect(spec.HostConfig.ReadonlyRootfs).toBe(true)
        expect(spec.HostConfig.Tmpfs['/tmp']).toContain('size=64m')
        expect(spec.HostConfig.PidsLimit).toBeGreaterThan(0)
        expect(spec.HostConfig.Memory).toBeGreaterThan(0)
        expect(spec.HostConfig.MemorySwap).toBe(spec.HostConfig.Memory)
        expect(spec.HostConfig.NanoCpus).toBeGreaterThan(0)
        expect(spec.HostConfig.LogConfig.Type).toBe('json-file')
        expect(spec.HostConfig.LogConfig.Config['max-size']).toBe('10m')
        expect(spec.HostConfig.PublishAllPorts).toBe(false)
        expect(spec.HostConfig.PortBindings).toEqual({})
        expect(spec.HostConfig.Privileged).toBe(false)
        expect(spec.HostConfig.NetworkMode).toBe(
            `deployer-svc-${claims.serviceId}`
        )
        expect(JSON.stringify(spec)).not.toContain('docker.sock')
        expect(spec).not.toHaveProperty('Binds')
        expect(spec.HostConfig).not.toHaveProperty('Binds')
        expect(spec.HostConfig).not.toHaveProperty('PidMode')
        expect(spec.HostConfig).not.toHaveProperty('IpcMode')
        expect(spec.Labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.child': 'true',
            'deployer.workload_id': claims.sub,
            'deployer.project_id': claims.projectId,
            'deployer.service_id': claims.serviceId,
            'deployer.environment': claims.environment,
            'deployer.deployment_id': claims.deploymentId,
            'deployer.organization_id': claims.organizationId,
        })
    })

    it('refuses a non-digest image', () => {
        expect(() =>
            buildHardenedProcessSpec({
                claims,
                name: 'worker',
                image: 'registry.example/app:latest',
                command: ['node', 'x.js'],
            })
        ).toThrow(/digest/i)
    })

    it('selects only child-labeled orphan/expired containers', () => {
        const now = new Date('2026-01-01T02:00:00.000Z')
        const labels = ownershipLabelsFor(processIdentityFromClaims(claims))
        const active = processRow({
            containerId: 'active',
            expiresAt: new Date('2026-01-01T03:00:00.000Z'),
        })
        const expired = processRow({
            id: '00000000-0000-4000-8000-000000000002',
            containerId: 'expired',
            expiresAt: new Date('2026-01-01T00:30:00.000Z'),
        })
        const rows = [active, expired]
        const containers = [
            { id: 'active', name: 'a', labels, status: 'running' },
            { id: 'expired', name: 'e', labels, status: 'running' },
            { id: 'orphan', name: 'o', labels, status: 'running' },
            {
                id: 'foreign-child',
                name: 'f',
                labels: {
                    'deployer.child': 'true',
                    'deployer.managed_reason': 'runtime_app_child',
                    'deployer.workload_id': 'other',
                    'deployer.organization_id': claims.organizationId,
                    'deployer.service_id': claims.serviceId,
                    'deployer.deployment_id': claims.deploymentId,
                },
                status: 'running',
            },
            {
                id: 'not-ours',
                name: 'n',
                labels: {
                    'deployer.child': 'true',
                    'deployer.managed_reason': 'deployment',
                },
                status: 'running',
            },
            {
                id: 'plain',
                name: 'p',
                labels: { 'deployer.child': 'false' },
                status: 'running',
            },
        ]
        const orphans = selectOrphanProcessContainers(containers, rows, now)
        expect(orphans.map((entry) => entry.id).sort()).toEqual([
            'expired',
            'foreign-child',
            'orphan',
        ])
    })

    it('round-trips process/job cursors and validates schedule expressions', () => {
        const cursor = encodeProcessLogCursor({
            at: '2026-01-01T00:00:00.000Z',
            id: 'line-1',
        })
        expect(decodeProcessLogCursor(cursor)).toEqual({
            at: '2026-01-01T00:00:00.000Z',
            atMs: Date.parse('2026-01-01T00:00:00.000Z'),
            id: 'line-1',
        })
        expect(decodeProcessLogCursor('bad')).toBeNull()
        expect(decodeJobsCursor(encodeJobsCursor(12))).toBe(12)
        expect(decodeJobsCursor('bad')).toBeNull()

        expect(
            validateScheduleSpec({ kind: 'cron', expression: '*/5 * * * *' })
        ).toEqual({ ok: true })
        expect(
            validateScheduleSpec({ kind: 'interval', expression: '15m' })
        ).toEqual({ ok: true })
        expect(
            validateScheduleSpec({ kind: 'cron', expression: 'nope' })
        ).toMatchObject({ ok: false, reason: 'invalid_schedule_expression' })
        expect(
            validateScheduleSpec({
                kind: 'cron',
                expression: '*/5 * * * *',
                timezone: 'Not/AZone',
            })
        ).toMatchObject({ ok: false, reason: 'invalid_timezone' })
        expect(
            computeScheduleNextRunAt(
                { kind: 'interval', expression: '60s', timezone: null },
                new Date('2026-01-01T00:00:00.000Z')
            )?.toISOString()
        ).toBe('2026-01-01T00:01:00.000Z')
    })

    it('resolves deployment digest images and task allowlists', () => {
        expect(
            resolveDeploymentImage({
                containerImage: 'registry.example/app',
                imageDigest: G04_TEST_IMAGE_DIGEST,
            })
        ).toEqual({
            image: 'registry.example/app',
            imageDigest: G04_TEST_IMAGE_DIGEST,
        })
        expect(
            resolveDeploymentImage({ containerImage: null, imageDigest: null })
        ).toBeNull()
        expect(
            taskCommandAllowed(
                ['bun', 'run', 'task.ts'],
                taskAllowlistFor({ taskCommandAllowlist: null })
            )
        ).toBe(true)
        expect(
            taskCommandAllowed(
                ['curl', 'http://example.test'],
                taskAllowlistFor({ taskCommandAllowlist: null })
            )
        ).toBe(false)
        expect(
            taskCommandAllowed(
                ['bun', 'x'],
                taskAllowlistFor({ taskCommandAllowlist: ['echo'] })
            )
        ).toBe(false)
    })
})
