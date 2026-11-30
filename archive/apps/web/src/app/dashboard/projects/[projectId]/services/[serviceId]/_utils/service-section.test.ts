import { describe, expect, it } from 'vitest'

import {
    DEFAULT_SERVICE_SECTION,
    SERVICE_SECTIONS,
    serviceSectionFromSegment,
} from './service-section'

describe('service section from URL segment', () => {
    it('lands on Overview for the service root', () => {
        expect(serviceSectionFromSegment(null)).toBe('overview')
        expect(DEFAULT_SERVICE_SECTION).toBe('overview')
    })

    it('is three tabs; deployments is an outbound link, not a tab', () => {
        expect(SERVICE_SECTIONS).toEqual(['overview', 'logs', 'configuration'])
        expect(serviceSectionFromSegment('deployments')).toBe('overview')
    })

    it('keeps every routed section', () => {
        for (const section of SERVICE_SECTIONS) {
            expect(serviceSectionFromSegment(section)).toBe(section)
        }
    })

    it('maps every configuration sub-page to the Configuration section', () => {
        // `useSelectedLayoutSegment()` only returns the first level, so the
        // sub-pages are not seen here; the section must still resolve.
        expect(serviceSectionFromSegment('configuration')).toBe('configuration')
    })

    it('falls back for unknown segments instead of rendering a blank nav', () => {
        expect(serviceSectionFromSegment('nope')).toBe('overview')
        expect(serviceSectionFromSegment('')).toBe('overview')
    })
})
