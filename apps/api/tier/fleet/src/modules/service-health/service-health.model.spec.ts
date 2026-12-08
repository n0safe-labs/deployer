import { describe, expect, it } from 'vitest'

import {
    buildDeclaredProbeUrl,
    isFailureTransition,
    isRecoveryTransition,
    joinProbePath,
    nextRun,
    probeConfigSnapshot,
    probeStatus,
    retentionCutoff,
    SERVICE_HEALTH_RETENTION_MS,
    SERVICE_HEALTH_SWEEP_INTERVAL_MS,
} from './service-health.model'

const NOW = new Date('2026-12-08T12:00:00.000Z')

describe('service health arithmetic', () => {
    it('cuts retention at 30 days before now', () => {
        expect(retentionCutoff(NOW).toISOString()).toBe(
            new Date(NOW.getTime() - SERVICE_HEALTH_RETENTION_MS).toISOString()
        )
    })

    it('stamps the next run one interval after the sweep', () => {
        expect(nextRun(NOW).toISOString()).toBe(
            new Date(
                NOW.getTime() + SERVICE_HEALTH_SWEEP_INTERVAL_MS
            ).toISOString()
        )
        expect(nextRun(NOW, 5_000).toISOString()).toBe(
            new Date(NOW.getTime() + 5_000).toISOString()
        )
    })

    it('maps a probe verdict onto the health_checks vocabulary', () => {
        expect(probeStatus({ healthy: true })).toBe('healthy')
        expect(probeStatus({ healthy: false })).toBe('unhealthy')
    })
})

describe('health transitions', () => {
    it('treats the first unhealthy observation as a failure', () => {
        expect(isFailureTransition(null, 'unhealthy')).toBe(true)
        expect(isFailureTransition(undefined, 'unhealthy')).toBe(true)
        expect(isFailureTransition('healthy', 'unhealthy')).toBe(true)
        expect(isFailureTransition('unknown', 'unhealthy')).toBe(true)
        expect(isFailureTransition('starting', 'unhealthy')).toBe(true)
    })

    it('does not repeat a failure while the service stays unhealthy', () => {
        expect(isFailureTransition('unhealthy', 'unhealthy')).toBe(false)
        expect(isFailureTransition('unhealthy', 'healthy')).toBe(false)
    })

    it('recovers only after an observed unhealthy row', () => {
        expect(isRecoveryTransition('unhealthy', 'healthy')).toBe(true)
        expect(isRecoveryTransition(null, 'healthy')).toBe(false)
        expect(isRecoveryTransition('unknown', 'healthy')).toBe(false)
        expect(isRecoveryTransition('healthy', 'healthy')).toBe(false)
        expect(isRecoveryTransition('unhealthy', 'unhealthy')).toBe(false)
    })
})

describe('probe path joining', () => {
    it('keeps a root or base path and appends the declared path', () => {
        expect(joinProbePath(null, '/health')).toBe('/health')
        expect(joinProbePath('/', '/health')).toBe('/health')
        expect(joinProbePath('/api', '/health')).toBe('/api/health')
        expect(joinProbePath('/api/', '/health')).toBe('/api/health')
        expect(joinProbePath('/api', '/')).toBe('/api/')
        expect(joinProbePath(null, null)).toBe('/')
        expect(joinProbePath('', '')).toBe('/')
    })

    it('refuses traversal, a missing leading slash and URL syntax', () => {
        for (const path of [
            '../admin',
            '/../admin',
            '/api/../admin',
            'health',
            '/health?x=1',
            '/health#frag',
            'https://evil.example',
            '/health with space',
        ]) {
            expect(joinProbePath(null, path), path).toBeNull()
        }
        expect(joinProbePath('/../admin', '/health')).toBeNull()
    })
})

describe('declared probe URL', () => {
    it('builds from a public host, scheme, port and path', () => {
        expect(
            buildDeclaredProbeUrl({
                scheme: 'HTTPS',
                host: 'App.Example.com',
                port: 8443,
                path: '/healthz',
            })
        ).toBe('https://app.example.com:8443/healthz')
        expect(
            buildDeclaredProbeUrl({
                scheme: 'http',
                host: 'app.example.com',
                port: null,
                path: '/',
            })
        ).toBe('http://app.example.com/')
    })

    it('refuses the loopback default and any non-public host', () => {
        for (const host of ['127.0.0.1', 'localhost', '10.0.0.7', '::1']) {
            expect(
                buildDeclaredProbeUrl({
                    scheme: 'http',
                    host,
                    port: 80,
                    path: '/health',
                }),
                host
            ).toBeNull()
        }
    })

    it('refuses an unknown scheme, a bad port and an unsafe path', () => {
        expect(
            buildDeclaredProbeUrl({
                scheme: 'ftp',
                host: 'app.example.com',
                port: null,
                path: '/health',
            })
        ).toBeNull()
        expect(
            buildDeclaredProbeUrl({
                scheme: 'https',
                host: 'app.example.com',
                port: 70_000,
                path: '/health',
            })
        ).toBeNull()
        expect(
            buildDeclaredProbeUrl({
                scheme: 'https',
                host: 'app.example.com',
                port: null,
                path: '/../etc/passwd',
            })
        ).toBeNull()
    })
})

describe('probe config snapshot', () => {
    it('carries the declaration and no secret field', () => {
        expect(
            probeConfigSnapshot({
                path: '/health',
                method: 'post',
                scheme: 'HTTPS',
                host: 'app.example.com',
                port: 443,
                expectedStatus: 204,
                expectedText: 'ok',
            })
        ).toEqual({
            kind: 'http',
            path: '/health',
            method: 'POST',
            scheme: 'https',
            host: 'app.example.com',
            port: 443,
            expectedStatus: 204,
            expectedText: 'ok',
        })
    })
})
