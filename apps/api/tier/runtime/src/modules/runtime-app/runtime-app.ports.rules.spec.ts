import { describe, expect, it } from 'vitest'

import {
    RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY,
    RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD_DEFAULT,
    RUNTIME_APP_PUBLIC_PORT_POOL_DEPENDENCY,
    composePublicPortUrl,
    normalizePublicHost,
    portAllocationFingerprint,
    resolveRuntimeAppPortsConfig,
    toRuntimePortPublication,
    validatePortAllocationInput,
} from './runtime-app.ports.rules'

const NOW = new Date('2026-01-01T00:00:00.000Z')

describe('public port rules', () => {
    it('resolves env pool, host, scheme, quota/rate limits and clamps bounds', () => {
        const config = resolveRuntimeAppPortsConfig({
            RUNTIME_APP_PUBLIC_PORT_POOL_START: '20000',
            RUNTIME_APP_PUBLIC_PORT_POOL_END: '20010',
            RUNTIME_APP_PUBLIC_HOST: 'Apps.Example.COM',
            RUNTIME_APP_PUBLIC_PORT_SCHEME: 'http',
            RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD: '2',
            RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_PER_MINUTE: '4',
            RUNTIME_APP_PUBLIC_PORT_TTL_SECONDS: '120',
        })
        expect(config).toEqual({
            pool: { start: 20000, end: 20010 },
            defaultPublicHost: 'apps.example.com',
            scheme: 'http',
            maxActivePerWorkload: 2,
            allocateRateLimitPerMinute: 4,
            defaultTtlSeconds: 120,
        })
        expect(
            resolveRuntimeAppPortsConfig({
                RUNTIME_APP_PUBLIC_PORT_POOL_START: '30000',
                RUNTIME_APP_PUBLIC_PORT_POOL_END: '20000',
            }).pool
        ).toBeNull()
        expect(resolveRuntimeAppPortsConfig({}).maxActivePerWorkload).toBe(
            RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD_DEFAULT
        )
        expect(
            resolveRuntimeAppPortsConfig({
                RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD: '999999',
            }).maxActivePerWorkload
        ).toBe(50)
    })

    it('validates allocation inputs and rejects typed pool/host refusals', () => {
        const config = resolveRuntimeAppPortsConfig({
            RUNTIME_APP_PUBLIC_PORT_POOL_START: '20000',
            RUNTIME_APP_PUBLIC_PORT_POOL_END: '20001',
            RUNTIME_APP_PUBLIC_HOST: 'apps.example.com',
        })
        const valid = validatePortAllocationInput(
            { targetPort: 8080, publicHost: 'Other.Example.com' },
            { config, now: NOW }
        )
        expect(valid.ok).toBe(true)
        if (valid.ok) {
            expect(valid.allocation).toMatchObject({
                targetPort: 8080,
                protocol: 'tcp',
                publicHost: 'other.example.com',
                ttlSeconds: 3600,
                processId: null,
                sidecarId: null,
            })
            expect(valid.allocation.expiresAt).toEqual(
                new Date(NOW.getTime() + 3600 * 1000)
            )
            expect(valid.allocation.fingerprint).toBe(
                portAllocationFingerprint({
                    targetPort: 8080,
                    protocol: 'tcp',
                    publicHost: 'other.example.com',
                    ttlSeconds: 3600,
                })
            )
        }
        const invalidPort = validatePortAllocationInput(
            { targetPort: 0 },
            { config, now: NOW }
        )
        expect(invalidPort).toMatchObject({
            ok: false,
            kind: 'invalid',
            reason: 'invalid_target_port',
        })
        const invalidProtocol = validatePortAllocationInput(
            { targetPort: 80, protocol: 'icmp' },
            { config, now: NOW }
        )
        expect(invalidProtocol).toMatchObject({
            ok: false,
            kind: 'invalid',
            reason: 'invalid_protocol',
        })
        const invalidTtl = validatePortAllocationInput(
            { targetPort: 80, ttlSeconds: 10 },
            { config, now: NOW }
        )
        expect(invalidTtl).toMatchObject({
            ok: false,
            kind: 'invalid',
            reason: 'invalid_ttl',
        })
        const invalidHost = validatePortAllocationInput(
            { targetPort: 80, publicHost: 'https://bad.example' },
            { config, now: NOW }
        )
        expect(invalidHost).toMatchObject({
            ok: false,
            kind: 'invalid',
            reason: 'invalid_public_host',
        })
        const poolMissing = validatePortAllocationInput(
            { targetPort: 80 },
            { config: { ...config, pool: null }, now: NOW }
        )
        expect(poolMissing).toMatchObject({
            ok: false,
            kind: 'refusal',
            refusal: {
                code: 'public_port_pool_unavailable',
                dependency: RUNTIME_APP_PUBLIC_PORT_POOL_DEPENDENCY,
            },
        })
        const hostMissing = validatePortAllocationInput(
            { targetPort: 80 },
            { config: { ...config, defaultPublicHost: null }, now: NOW }
        )
        expect(hostMissing).toMatchObject({
            ok: false,
            kind: 'refusal',
            refusal: {
                code: 'public_host_unavailable',
                dependency: RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY,
            },
        })
    })

    it('normalizes hosts, composes URLs, fingerprints and maps views', () => {
        expect(normalizePublicHost(' Apps.Example.com ')).toBe(
            'apps.example.com'
        )
        expect(normalizePublicHost('https://apps.example.com')).toBeNull()
        expect(normalizePublicHost('bad host')).toBeNull()
        expect(
            composePublicPortUrl({
                scheme: 'https',
                publicHost: 'apps.example.com',
                publicPort: 20000,
            })
        ).toBe('https://apps.example.com:20000')
        const left = portAllocationFingerprint({
            targetPort: 80,
            protocol: 'tcp',
            publicHost: 'apps.example.com',
            ttlSeconds: 3600,
        })
        const right = portAllocationFingerprint({
            targetPort: 81,
            protocol: 'tcp',
            publicHost: 'apps.example.com',
            ttlSeconds: 3600,
        })
        expect(left).not.toBe(right)
        const view = toRuntimePortPublication({
            id: '00000000-0000-4000-8000-000000000001',
            organizationId: 'org',
            projectId: null,
            environmentId: null,
            environment: 'production',
            serviceId: 'service',
            deploymentId: 'deployment',
            workloadId: 'workload',
            nodeId: 'node',
            portLeaseId: '00000000-0000-4000-8000-000000000002',
            processId: null,
            sidecarId: null,
            targetPort: 8080,
            protocol: 'tcp',
            publicHost: 'apps.example.com',
            publicPort: 20000,
            publicUrl: 'https://apps.example.com:20000',
            status: 'exposed',
            ingressProvider: 'ingress',
            ingressRouteId: '00000000-0000-4000-8000-000000000003',
            ingressRouteName: 'route',
            refusalCode: null,
            dependency: null,
            manualPath: null,
            routeRevokedAt: null,
            revokeRefusalCode: null,
            revokeDependency: null,
            revokeManualPath: null,
            expiresAt: new Date(NOW.getTime() + 1000),
            releasedAt: null,
            idempotencyKey: null,
            requestFingerprint: null,
            metadata: {},
            createdAt: NOW,
            updatedAt: NOW,
        })
        expect(view).toMatchObject({
            leaseId: '00000000-0000-4000-8000-000000000002',
            publicHost: 'apps.example.com',
            publicUrl: 'https://apps.example.com:20000',
            status: 'exposed',
            ingress: {
                provider: 'ingress',
                routeId: '00000000-0000-4000-8000-000000000003',
                routeName: 'route',
            },
            refusal: null,
        })
    })
})
