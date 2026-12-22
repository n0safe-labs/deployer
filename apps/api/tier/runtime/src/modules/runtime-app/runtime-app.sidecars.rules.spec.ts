import { describe, expect, it } from 'vitest'

import { normalizeHardeningPolicy } from './runtime-app.process-hardening'
import {
    RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES,
    RUNTIME_SIDECAR_DEFAULT_NANO_CPUS,
    RUNTIME_SIDECAR_DEFAULT_PIDS_LIMIT,
    RUNTIME_SIDECAR_TTL_DEFAULT_SECONDS,
    sidecarContainerNameFor,
    sidecarLabelsFor,
    toRuntimeSidecar,
    validateSidecarCreate,
    type RuntimeAppSidecarRecord,
} from './runtime-app.sidecars.rules'

const IMAGE = `registry.example/app@sha256:${'a'.repeat(64)}`
const NOW = new Date('2026-01-01T00:00:00.000Z')
const CLAIMS = {
    organizationId: 'org-1',
    projectId: 'project-1',
    environment: 'production',
    serviceId: 'service-1',
    deploymentId: 'deployment-1',
    sub: 'workload-1',
}

function baseInput(overrides: Record<string, unknown> = {}) {
    return {
        image: IMAGE,
        command: ['node', 'sidecar.js'],
        ...overrides,
    }
}

describe('sidecar rules validation', () => {
    it('normalizes defaults, resources, hardening, expiry and container identity', () => {
        const result = validateSidecarCreate(baseInput(), { now: NOW })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.requestedName).toBeNull()
        expect(result.image).toBe('registry.example/app')
        expect(result.imageDigest).toBe(`sha256:${'a'.repeat(64)}`)
        expect(result.spec.resources).toEqual({
            pidsLimit: RUNTIME_SIDECAR_DEFAULT_PIDS_LIMIT,
            memoryBytes: RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES,
            nanoCpus: RUNTIME_SIDECAR_DEFAULT_NANO_CPUS,
            diskBytes: 1_073_741_824,
        })
        expect(result.spec.hardening).toMatchObject({
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
        })
        expect(result.spec.restartPolicy).toBe('no')
        expect(result.spec.ttlSeconds).toBe(RUNTIME_SIDECAR_TTL_DEFAULT_SECONDS)
        expect(result.expiresAt).toEqual(new Date(NOW.getTime() + 3600 * 1000))
        expect(sidecarContainerNameFor('workload-1', 'cache')).toBe(
            'sidecar-workload-cache'
        )
        expect(
            sidecarLabelsFor({ ...CLAIMS, workloadId: 'workload-1' })
        ).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_reason': 'runtime_app_sidecar',
            'deployer.sidecar': 'true',
            'deployer.workload_id': 'workload-1',
            'deployer.service_id': 'service-1',
            'deployer.deployment_id': 'deployment-1',
            'deployer.organization_id': 'org-1',
        })
        expect(
            sidecarLabelsFor({ ...CLAIMS, workloadId: 'workload-1' })[
                'deployer.child'
            ]
        ).toBeUndefined()
    })

    it('accepts bounded env, envRefs, ports, volumes, readiness and restart policy', () => {
        const result = validateSidecarCreate(
            baseInput({
                name: 'redis-cache',
                env: { LOG_LEVEL: 'info' },
                envRefs: [
                    { name: 'REDIS_PASSWORD', secretRef: 'secret:redis' },
                ],
                ports: [{ port: 6379, protocol: 'tcp' }],
                volumes: [
                    {
                        name: 'cache',
                        mountPath: '/data/cache',
                        sizeBytes: 1024,
                    },
                ],
                readiness: {
                    httpGet: { path: '/healthz', port: 8080 },
                    initialDelaySeconds: 5,
                },
                restartPolicy: 'on_failure',
                ttlSeconds: 120,
                resources: { pidsLimit: 64, memoryBytes: 1024 * 1024 },
            }),
            { now: NOW }
        )
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.requestedName).toBe('redis-cache')
        expect(result.spec.envRefs).toEqual([
            { name: 'REDIS_PASSWORD', secretRef: 'secret:redis' },
        ])
        expect(result.spec.ports).toEqual([{ port: 6379, protocol: 'tcp' }])
        expect(result.spec.volumes).toEqual([
            { name: 'cache', mountPath: '/data/cache', sizeBytes: 1024 },
        ])
        expect(result.spec.readiness).toEqual({
            httpGet: { path: '/healthz', port: 8080 },
            initialDelaySeconds: 5,
        })
        expect(result.spec.restartPolicy).toBe('on_failure')
        expect(result.expiresAt).toEqual(new Date(NOW.getTime() + 120 * 1000))
    })

    it('rejects invalid names, images, commands, env, envRefs, ports, volumes, readiness, restart and ttl', () => {
        const cases: Array<[Record<string, unknown>, string]> = [
            [{ name: 'Bad_Name' }, 'invalid_sidecar_name'],
            [{ image: 'registry.example/app:latest' }, 'invalid_image_digest'],
            [{ command: [] }, 'invalid_command'],
            [{ env: { 'BAD-KEY': 'x' } }, 'invalid_env'],
            [
                {
                    env: { DUP: 'x' },
                    envRefs: [{ name: 'DUP', secretRef: 'secret:a' }],
                },
                'invalid_env_ref',
            ],
            [{ ports: [{ port: 70000, protocol: 'tcp' }] }, 'invalid_port'],
            [
                { ports: [{ port: 80, protocol: 'tcp', hostPort: 8080 }] },
                'host_port_forbidden',
            ],
            [
                {
                    volumes: [
                        { name: 'v', mountPath: 'relative', sizeBytes: 1 },
                    ],
                },
                'invalid_volume',
            ],
            [
                {
                    volumes: [
                        {
                            name: 'v',
                            mountPath: '/var/run/docker.sock',
                        },
                    ],
                },
                'invalid_volume',
            ],
            [
                {
                    volumes: [
                        {
                            name: 'v',
                            mountPath: '/data/../etc',
                        },
                    ],
                },
                'invalid_volume',
            ],
            [
                {
                    volumes: [
                        { name: 'v', mountPath: '/data', source: '/host' },
                    ],
                },
                'volume_host_source_forbidden',
            ],
            [
                { readiness: { httpGet: { path: 'health', port: 80 } } },
                'invalid_readiness',
            ],
            [{ readiness: { tcpSocket: { port: 0 } } }, 'invalid_readiness'],
            [{ restartPolicy: 'sometimes' }, 'invalid_restart_policy'],
            [{ ttlSeconds: 10 }, 'invalid_ttl'],
        ]
        for (const [override, reason] of cases) {
            const result = validateSidecarCreate(baseInput(override), {
                now: NOW,
            })
            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.kind).toBe('invalid')
                expect(result.reason).toBe(reason)
            }
        }
    })

    it('rejects hardening weakening with typed reasons and details', () => {
        const cases: Array<[Record<string, unknown>, string, string]> = [
            [{ privileged: true }, 'privileged_forbidden', 'privileged'],
            [{ runAsUid: 0 }, 'run_as_root_forbidden', 'runAsUid'],
            [
                { capabilitiesAdd: ['NET_ADMIN'] },
                'capabilities_add_forbidden',
                'capabilitiesAdd',
            ],
            [
                { capabilitiesDrop: ['NET_RAW'] },
                'capabilities_drop_required',
                'capabilitiesDrop',
            ],
            [
                { readonlyRootfs: false },
                'readonly_rootfs_required',
                'readonlyRootfs',
            ],
            [
                { noNewPrivileges: false },
                'no_new_privileges_required',
                'noNewPrivileges',
            ],
            [
                { seccompProfile: 'unconfined' },
                'seccomp_profile_unsupported',
                'seccompProfile',
            ],
        ]
        for (const [hardening, reason, field] of cases) {
            const result = validateSidecarCreate(baseInput({ hardening }), {
                now: NOW,
            })
            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.kind).toBe('precondition')
                expect(result.reason).toBe(reason)
                expect(result.details).toMatchObject({
                    field,
                    dependency: 'process-policy',
                })
            }
        }
    })

    it('rejects resources over workload policy caps and clamps defaults to policy', () => {
        const overMemory = validateSidecarCreate(
            baseInput({ resources: { memoryBytes: 600 * 1024 * 1024 } }),
            {
                now: NOW,
                policy: { maxMemoryBytes: 512 * 1024 * 1024, maxCpuNano: 1e9 },
            }
        )
        expect(overMemory.ok).toBe(false)
        if (!overMemory.ok) {
            expect(overMemory.kind).toBe('precondition')
            expect(overMemory.reason).toBe('resource_limit_exceeded')
            expect(overMemory.details).toMatchObject({
                field: 'resources.memoryBytes',
                limit: 512 * 1024 * 1024,
            })
        }
        const clamped = validateSidecarCreate(baseInput(), {
            now: NOW,
            policy: {
                maxMemoryBytes: 64 * 1024 * 1024,
                maxCpuNano: 250_000_000,
            },
        })
        expect(clamped.ok).toBe(true)
        if (clamped.ok) {
            expect(clamped.spec.resources.memoryBytes).toBe(64 * 1024 * 1024)
            expect(clamped.spec.resources.nanoCpus).toBe(250_000_000)
        }
        const overNano = validateSidecarCreate(
            baseInput({ resources: { nanoCpus: 2_000_000_000 } }),
            { now: NOW, policy: { maxCpuNano: 1_000_000_000 } }
        )
        expect(overNano.ok).toBe(false)
        if (!overNano.ok) {
            expect(overNano.reason).toBe('resource_limit_exceeded')
            expect(overNano.details.field).toBe('resources.nanoCpus')
        }
    })

    it('rejects a removed parent and maps records to contract views', () => {
        const removed = validateSidecarCreate(baseInput(), {
            now: NOW,
            parent: { status: 'removed' },
        })
        expect(removed.ok).toBe(false)
        if (!removed.ok) expect(removed.reason).toBe('parent_process_removed')

        const valid = validateSidecarCreate(
            baseInput({
                name: 'cache',
                readiness: { tcpSocket: { port: 5000 } },
            }),
            {
                now: NOW,
                hardeningPolicy: normalizeHardeningPolicy({
                    runAsUid: 1001,
                    runAsGid: 1001,
                }),
            }
        )
        expect(valid.ok).toBe(true)
        if (!valid.ok) return
        const row: RuntimeAppSidecarRecord = {
            id: '00000000-0000-4000-8000-000000000001',
            organizationId: CLAIMS.organizationId,
            projectId: CLAIMS.projectId,
            environmentId: '00000000-0000-4000-8000-000000000002',
            environment: CLAIMS.environment,
            serviceId: CLAIMS.serviceId,
            deploymentId: CLAIMS.deploymentId,
            workloadId: CLAIMS.sub,
            nodeId: 'node-1',
            parentProcessId: null,
            name: 'cache',
            image: valid.image,
            imageDigest: valid.imageDigest,
            command: valid.command,
            spec: valid.spec as unknown as Record<string, unknown>,
            ownershipLabels: sidecarLabelsFor({
                ...CLAIMS,
                workloadId: CLAIMS.sub,
            }),
            status: 'running',
            containerId: 'container_1',
            exitCode: null,
            restartCount: 0,
            pidsLimit: valid.spec.resources.pidsLimit,
            memoryBytes: valid.spec.resources.memoryBytes,
            nanoCpus: valid.spec.resources.nanoCpus,
            diskBytes: valid.spec.resources.diskBytes,
            expiresAt: valid.expiresAt,
            stoppedAt: null,
            removedAt: null,
            lastError: null,
            createdBy: 'actor',
            createdAt: NOW,
            updatedAt: NOW,
        }
        const view = toRuntimeSidecar(row, {
            status: 'healthy',
            source: 'engine',
            reason: null,
        })
        expect(view).toMatchObject({
            id: row.id,
            serviceId: CLAIMS.serviceId,
            workloadId: CLAIMS.sub,
            status: 'running',
            health: { status: 'healthy', source: 'engine', reason: null },
        })
        expect(view.spec.hardening?.runAsUid).toBe(1001)
        expect(view.spec.readiness).toEqual({ tcpSocket: { port: 5000 } })
        expect(view.expiresAt).toBe(valid.expiresAt.toISOString())
    })
})
