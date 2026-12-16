import { describe, expect, it } from 'vitest'

import {
    hasLegalHoldSubject,
    holdCoversEvent,
    legalHoldIsActive,
    legalHoldWindowIsOrdered,
    type HoldableAuditEvent,
    type LegalHoldWindow,
} from './platform-audit.holds'

const AT = new Date('2026-12-09T12:00:00.000Z')

const hold = (patch: Partial<LegalHoldWindow> = {}): LegalHoldWindow => ({
    scope: 'platform_audit',
    status: 'active',
    actorUserId: null,
    resourceType: null,
    resourceId: null,
    projectId: null,
    windowFrom: null,
    windowTo: null,
    releasedAt: null,
    ...patch,
})

const event = (
    patch: Partial<HoldableAuditEvent> = {}
): HoldableAuditEvent => ({
    scope: 'platform_audit',
    actorUserId: 'user-1',
    resourceType: 'service',
    resourceId: 'svc-1',
    projectId: 'project-1',
    occurredAt: AT,
    ...patch,
})

describe('the legal-hold matcher', () => {
    it('matches on any actor when the hold names none', () => {
        expect(holdCoversEvent(hold(), event())).toBe(true)
        expect(holdCoversEvent(hold(), event({ actorUserId: 'user-2' }))).toBe(
            true
        )
    })

    it('matches each selector individually', () => {
        expect(holdCoversEvent(hold({ actorUserId: 'user-1' }), event())).toBe(
            true
        )
        expect(
            holdCoversEvent(
                hold({ resourceType: 'service', resourceId: 'svc-1' }),
                event()
            )
        ).toBe(true)
        expect(holdCoversEvent(hold({ projectId: 'project-1' }), event())).toBe(
            true
        )
    })

    it('rejects an event that misses one named selector', () => {
        expect(holdCoversEvent(hold({ actorUserId: 'user-2' }), event())).toBe(
            false
        )
        expect(
            holdCoversEvent(
                hold({ resourceType: 'service', resourceId: 'svc-2' }),
                event()
            )
        ).toBe(false)
        expect(holdCoversEvent(hold({ projectId: 'project-2' }), event())).toBe(
            false
        )
        expect(
            holdCoversEvent(hold({ resourceType: 'deployment' }), event())
        ).toBe(false)
    })

    it('requires every named selector to match together', () => {
        const combined = hold({
            actorUserId: 'user-1',
            resourceType: 'service',
            resourceId: 'svc-1',
            projectId: 'project-1',
        })
        expect(holdCoversEvent(combined, event())).toBe(true)
        expect(
            holdCoversEvent(combined, event({ projectId: 'project-2' }))
        ).toBe(false)
    })

    it('treats the window ends as inclusive', () => {
        const windowed = hold({ windowFrom: AT, windowTo: AT })
        expect(holdCoversEvent(windowed, event({ occurredAt: AT }))).toBe(true)
        expect(
            holdCoversEvent(
                windowed,
                event({ occurredAt: new Date(AT.getTime() - 1) })
            )
        ).toBe(false)
        expect(
            holdCoversEvent(
                windowed,
                event({ occurredAt: new Date(AT.getTime() + 1) })
            )
        ).toBe(false)
    })

    it('never matches a released hold, whatever its selectors', () => {
        const released = hold({
            actorUserId: 'user-1',
            status: 'released',
            releasedAt: new Date('2026-12-08T00:00:00.000Z'),
        })
        expect(legalHoldIsActive(released)).toBe(false)
        expect(holdCoversEvent(released, event())).toBe(false)
    })

    it('requires both active status and no release instant', () => {
        expect(legalHoldIsActive(hold({ status: 'active' }))).toBe(true)
        expect(legalHoldIsActive(hold({ status: 'pending' }))).toBe(false)
        expect(legalHoldIsActive(hold({ status: 'rejected' }))).toBe(false)
        expect(
            legalHoldIsActive(
                hold({ status: 'active', releasedAt: new Date(AT) })
            )
        ).toBe(false)
        expect(
            legalHoldIsActive(
                hold({ status: 'released', releasedAt: new Date(AT) })
            )
        ).toBe(false)
        expect(holdCoversEvent(hold({ status: 'pending' }), event())).toBe(
            false
        )
        expect(holdCoversEvent(hold({ status: 'rejected' }), event())).toBe(
            false
        )
    })

    it('never matches across scopes', () => {
        expect(holdCoversEvent(hold({ scope: 'auth_audit' }), event())).toBe(
            false
        )
    })

    it('requires at least one subject selector, and resource type is not one', () => {
        expect(hasLegalHoldSubject({})).toBe(false)
        expect(hasLegalHoldSubject({ resourceType: 'service' })).toBe(false)
        expect(hasLegalHoldSubject({ actorUserId: '   ' })).toBe(false)
        expect(hasLegalHoldSubject({ actorUserId: 'user-1' })).toBe(true)
        expect(hasLegalHoldSubject({ resourceId: 'svc-1' })).toBe(true)
        expect(hasLegalHoldSubject({ projectId: 'project-1' })).toBe(true)
    })

    it('accepts an absent or one-ended window and rejects a reversed one', () => {
        expect(legalHoldWindowIsOrdered({})).toBe(true)
        expect(
            legalHoldWindowIsOrdered({ windowFrom: AT, windowTo: null })
        ).toBe(true)
        expect(legalHoldWindowIsOrdered({ windowFrom: AT, windowTo: AT })).toBe(
            true
        )
        expect(
            legalHoldWindowIsOrdered({
                windowFrom: new Date(AT.getTime() + 1),
                windowTo: AT,
            })
        ).toBe(false)
    })
})
