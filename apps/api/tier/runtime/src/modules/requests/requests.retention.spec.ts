import { describe, expect, it } from 'vitest'

import { retentionCutoff } from './requests.retention'
import { REQUEST_EVENT_RETENTION_DAYS } from './requests.types'

describe('retentionCutoff', () => {
    it('keeps exactly the configured number of days', () => {
        expect(
            retentionCutoff(new Date('2026-12-08T12:00:00.000Z')).toISOString()
        ).toBe('2026-12-01T12:00:00.000Z')
        expect(REQUEST_EVENT_RETENTION_DAYS).toBe(7)
    })

    it('accepts a shorter explicit window for a test or a policy change', () => {
        expect(
            retentionCutoff(
                new Date('2026-12-08T12:00:00.000Z'),
                1
            ).toISOString()
        ).toBe('2026-12-07T12:00:00.000Z')
    })
})
