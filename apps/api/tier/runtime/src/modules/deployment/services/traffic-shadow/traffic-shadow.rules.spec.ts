import { describe, expect, it } from 'vitest'

import {
    buildTrafficShadowDescriptor,
    defaultPrimaryServiceName,
    resolveShadowBackendUrl,
    validateShadowObservation,
    validateShadowPolicy,
} from './traffic-shadow.rules'

const candidate = {
    containerName: 'candidate-canary',
    network: 'private',
    port: 8080,
}

describe('traffic shadow pure rules', () => {
    it('builds a Traefik mirroring descriptor with filters and percent', () => {
        const descriptor = buildTrafficShadowDescriptor({
            policyId: 'p1',
            serviceId: 's1',
            environment: 'production',
            primaryServiceName: 'deploy-abc-svc',
            backendUrl: 'http://candidate-canary:8080',
            samplePercent: 25,
            headerMatches: { 'x-canary': 'true' },
            methods: ['GET', 'POST'],
            pathPrefix: '/api',
        })
        expect(descriptor).toEqual({
            kind: 'traefik_mirroring',
            serviceName: 'deploy-abc-svc-shadow',
            primaryServiceName: 'deploy-abc-svc',
            mirrorServiceName: 'deploy-abc-svc-mirror',
            config: {
                mirroring: {
                    service: 'deploy-abc-svc',
                    mirrors: [
                        {
                            name: 'deploy-abc-svc-mirror',
                            percent: 25,
                        },
                    ],
                },
            },
            mirrorBackend: {
                name: 'deploy-abc-svc-mirror',
                url: 'http://candidate-canary:8080',
            },
            match: {
                headers: { 'x-canary': 'true' },
                methods: ['GET', 'POST'],
                pathPrefix: '/api',
            },
        })
    })

    it('omits match when no filters are configured', () => {
        const descriptor = buildTrafficShadowDescriptor({
            policyId: 'p1',
            serviceId: 's1',
            environment: 'staging',
            primaryServiceName: 'primary',
            backendUrl: 'http://candidate:9000',
            samplePercent: 100,
            headerMatches: null,
            methods: null,
            pathPrefix: null,
        })
        expect(descriptor.match).toBeNull()
        expect(descriptor.config.mirroring.mirrors).toEqual([
            { name: 'primary-mirror', percent: 100 },
        ])
    })

    it('derives a stable default primary lane service name per service/environment', () => {
        expect(
            defaultPrimaryServiceName(
                '22222222-2222-4222-8222-222222222222',
                'Production'
            )
        ).toBe('deploy-22222222-2222-4222-8222-222222222222-production-svc')
        expect(defaultPrimaryServiceName('', '')).toBe('deploy-app-svc')
    })

    it('validates policy percent, headers, methods, path prefix and candidate', () => {
        expect(
            validateShadowPolicy({
                environment: 'production',
                candidate,
                samplePercent: 100,
                headerMatches: { 'x-canary': '1' },
                methods: ['GET'],
                pathPrefix: '/api',
            })
        ).toMatchObject({ ok: true })
        expect(
            validateShadowPolicy({
                environment: 'production',
                candidate,
                samplePercent: 0,
            })
        ).toMatchObject({ ok: false, code: 'shadow_policy_invalid' })
        expect(
            validateShadowPolicy({
                environment: 'production',
                candidate: { network: 'private' } as never,
                samplePercent: 10,
            })
        ).toMatchObject({ ok: false, code: 'shadow_target_invalid' })
        expect(
            validateShadowPolicy({
                environment: 'production',
                candidate,
                samplePercent: 10,
                headerMatches: { 'bad\nheader': '1' },
            })
        ).toMatchObject({ ok: false, code: 'shadow_policy_invalid' })
        expect(
            validateShadowPolicy({
                environment: 'production',
                candidate,
                samplePercent: 10,
                methods: ['GET', 'GET'],
            })
        ).toMatchObject({ ok: false, code: 'shadow_policy_invalid' })
        expect(
            validateShadowPolicy({
                environment: 'production',
                candidate,
                samplePercent: 10,
                pathPrefix: 'api',
            })
        ).toMatchObject({ ok: false, code: 'shadow_policy_invalid' })
    })

    it('resolves URL and host targets purely, refusing unsupported targets', () => {
        expect(
            resolveShadowBackendUrl({ url: 'http://candidate:8080/health' })
        ).toEqual({ ok: true, url: 'http://candidate:8080/health' })
        expect(
            resolveShadowBackendUrl({ host: 'candidate', port: 9000 })
        ).toEqual({ ok: true, url: 'http://candidate:9000' })
        expect(resolveShadowBackendUrl({ host: 'candidate' })).toMatchObject({
            ok: false,
            code: 'shadow_target_invalid',
        })
        expect(
            resolveShadowBackendUrl({ containerName: 'candidate', port: 8080 })
        ).toMatchObject({ ok: false, code: 'shadow_target_unsupported' })
    })

    it('validates observation counts without inventing zeros', () => {
        expect(
            validateShadowObservation({
                mirroredRequests: 3,
                totalRequests: 10,
            })
        ).toEqual({ ok: true, mirroredRequests: 3, totalRequests: 10 })
        expect(
            validateShadowObservation({
                mirroredRequests: 3,
                totalRequests: null,
            })
        ).toEqual({ ok: true, mirroredRequests: 3, totalRequests: null })
        expect(
            validateShadowObservation({
                mirroredRequests: -1,
                totalRequests: 10,
            })
        ).toMatchObject({ ok: false })
        expect(
            validateShadowObservation({
                mirroredRequests: 11,
                totalRequests: 10,
            })
        ).toMatchObject({ ok: false })
    })
})
