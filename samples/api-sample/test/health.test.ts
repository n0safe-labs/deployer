import { describe, expect, it } from 'vitest'
import { HealthController } from '../src/modules/health/health.controller'

describe('HealthController', () => {
    it('returns a plain ok payload for GET /health', () => {
        expect(new HealthController().health()).toEqual({ status: 'ok' })
    })
})
