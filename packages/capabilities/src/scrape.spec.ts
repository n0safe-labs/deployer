import { describe, expect, it } from 'vitest'

import {
    DEFAULT_SCRAPE_INTERVAL_SECONDS,
    DEFAULT_SCRAPE_PATH,
    scrapeDescriptor,
} from './scrape'

const facts = {
    serviceId: 'svc-1',
    projectId: 'prj-1',
    serviceName: 'api',
    environment: 'production',
}

const enabledValues = {
    'observability.metrics.enabled': true,
    'observability.metrics.path': '/internal/metrics',
    'observability.metrics.port': 9100,
    'observability.metrics.intervalSeconds': 30,
    'observability.metrics.scheme': 'https',
}

describe('scrapeDescriptor', () => {
    it('returns the saved descriptor with identity labels', () => {
        const result = scrapeDescriptor(enabledValues, facts)
        expect(result).toEqual({
            ok: true,
            descriptor: {
                enabled: true,
                path: '/internal/metrics',
                port: 9100,
                scheme: 'https',
                intervalSeconds: 30,
                labels: {
                    service: 'api',
                    service_id: 'svc-1',
                    project_id: 'prj-1',
                    environment: 'production',
                },
            },
        })
    })

    it('falls back to the path, scheme and interval defaults', () => {
        const result = scrapeDescriptor(
            {
                'observability.metrics.enabled': true,
                'observability.metrics.port': 8080,
            },
            facts
        )
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.descriptor.path).toBe(DEFAULT_SCRAPE_PATH)
        expect(result.descriptor.scheme).toBe('http')
        expect(result.descriptor.intervalSeconds).toBe(
            DEFAULT_SCRAPE_INTERVAL_SECONDS
        )
    })

    it('is not a scrape target when disabled, and does not require a port', () => {
        const result = scrapeDescriptor({}, facts)
        expect(result).toEqual({
            ok: true,
            descriptor: {
                enabled: false,
                path: DEFAULT_SCRAPE_PATH,
                port: 0,
                scheme: 'http',
                intervalSeconds: DEFAULT_SCRAPE_INTERVAL_SECONDS,
                labels: {
                    service: 'api',
                    service_id: 'svc-1',
                    project_id: 'prj-1',
                    environment: 'production',
                },
            },
        })
    })

    it('uses the service id when no name is known', () => {
        const result = scrapeDescriptor({}, { serviceId: 'svc-1' })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.descriptor.labels).toEqual({
            service: 'svc-1',
            service_id: 'svc-1',
        })
    })

    it('refuses enabled scraping with no port, and says why', () => {
        const result = scrapeDescriptor(
            { 'observability.metrics.enabled': true },
            facts
        )
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.reason).toContain('observability.metrics.port')
        expect(result.reason).toContain('no port')
    })

    it('refuses a path that is not absolute', () => {
        const result = scrapeDescriptor(
            { ...enabledValues, 'observability.metrics.path': 'metrics' },
            facts
        )
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.reason).toContain('must start with "/"')
    })

    it('refuses an unknown scheme and a zero interval', () => {
        const scheme = scrapeDescriptor(
            { ...enabledValues, 'observability.metrics.scheme': 'grpc' },
            facts
        )
        expect(scheme.ok).toBe(false)
        if (!scheme.ok) expect(scheme.reason).toContain('not http or https')

        const interval = scrapeDescriptor(
            { ...enabledValues, 'observability.metrics.intervalSeconds': 0 },
            facts
        )
        expect(interval.ok).toBe(false)
        if (!interval.ok) expect(interval.reason).toContain('greater than zero')
    })

    it('refuses a port that is not a TCP port', () => {
        for (const port of [0, 70_000, 80.5, '8080']) {
            const result = scrapeDescriptor(
                { ...enabledValues, 'observability.metrics.port': port },
                facts
            )
            expect(result.ok, String(port)).toBe(false)
            if (!result.ok) expect(result.reason).toContain('not a TCP port')
        }
    })
})
