import { describe, expect, it } from 'vitest'

import { emailDeliveredOf } from './invitation.repository'

/**
 * The delivery fact shown beside an invitation. A queued or in-flight outbox row is not a
 * failure: only a recorded `failed` status may render as "not delivered".
 */
describe('emailDeliveredOf', () => {
    it('maps a sent or failed attempt to a definite answer', () => {
        expect(emailDeliveredOf('sent')).toBe(true)
        expect(emailDeliveredOf('failed')).toBe(false)
    })

    it('keeps pending, sending and missing records unknown', () => {
        expect(emailDeliveredOf('pending')).toBeNull()
        expect(emailDeliveredOf('sending')).toBeNull()
        expect(emailDeliveredOf(null)).toBeNull()
    })
})
