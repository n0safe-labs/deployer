import { describe, expect, it } from 'vitest'

import { resolveWorkloadHealthcheck } from './service-healthcheck'

import type { ServiceHealthCheckConfig } from '../../runtime-runner.interface'

const base = (): ServiceHealthCheckConfig => ({
    path: '/health',
    port: 8080,
    intervalSeconds: 30,
    timeoutSeconds: 10,
    retries: 3,
    method: 'GET',
    scheme: 'http',
    host: '127.0.0.1',
    startPeriodSeconds: 0,
    expectedStatus: null,
    expectedText: null,
    command: null,
})

describe('resolveWorkloadHealthcheck (DEPLOY-069/PROJ-047)', () => {
    it('has no HTTP probe when the service declares no port', () => {
        expect(resolveWorkloadHealthcheck({ ...base(), port: null })).toBeNull()
        expect(resolveWorkloadHealthcheck(null)).toBeNull()
    })

    it('runs a command probe even without a port', () => {
        expect(
            resolveWorkloadHealthcheck({
                ...base(),
                port: null,
                command: 'pg_isready -U app',
            })
        ).toEqual(
            expect.objectContaining({
                url: '',
                test: ['CMD-SHELL', 'pg_isready -U app'],
                endpointPort: null,
            })
        )
    })

    it('keeps the plain GET as a wget spider on loopback', () => {
        const resolved = resolveWorkloadHealthcheck(base())

        expect(resolved).toEqual({
            url: 'http://127.0.0.1:8080/health',
            test: [
                'CMD-SHELL',
                'wget --no-verbose --tries=1 --spider "http://127.0.0.1:8080/health" || exit 1',
            ],
            intervalMs: 30_000,
            timeoutMs: 10_000,
            retries: 3,
            startPeriodMs: 0,
            endpointPort: 8080,
        })
    })

    it('adds the certificate exemption for an https probe', () => {
        const test = resolveWorkloadHealthcheck({
            ...base(),
            scheme: 'https',
            host: 'localhost',
            startPeriodSeconds: 45,
        })?.test

        expect(test?.[1]).toContain('--no-check-certificate')
        expect(test?.[1]).toContain('https://localhost:8080/health')
        expect(
            resolveWorkloadHealthcheck({ ...base(), startPeriodSeconds: 45 })
                ?.startPeriodMs
        ).toBe(45_000)
    })

    it('uses curl when the method or the expected answer needs it', () => {
        const head = resolveWorkloadHealthcheck({
            ...base(),
            method: 'HEAD',
        })
        expect(head?.test[1]).toContain('curl -k -sS')
        expect(head?.test[1]).toContain('--head')
        // Null status means any 2xx.
        expect(head?.test[1]).toContain('case "$code" in 2??)')

        const exact = resolveWorkloadHealthcheck({
            ...base(),
            method: 'POST',
            expectedStatus: 204,
            expectedText: "it's ready",
        })
        expect(exact?.test[1]).toContain('-X POST')
        expect(exact?.test[1]).toContain(`[ "$code" = '204' ]`)
        // The body check is quoted for sh: a quote in the text cannot break out.
        expect(exact?.test[1]).toContain(
            `grep -Fq 'it'\\''s ready' /tmp/deployer-health.body`
        )
    })

    it('runs a configured command probe instead of the HTTP probe', () => {
        const resolved = resolveWorkloadHealthcheck({
            ...base(),
            expectedStatus: 200,
            command: '  pg_isready -U app || exit 1  ',
        })

        expect(resolved?.test).toEqual([
            'CMD-SHELL',
            'pg_isready -U app || exit 1',
        ])
        expect(resolved?.url).toBe('http://127.0.0.1:8080/health')
    })
})
