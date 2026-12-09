import { describe, expect, it } from 'vitest'

import { impersonationState } from './impersonation'

describe('impersonationState', () => {
    it('leaves a normal session alone', () => {
        expect(
            impersonationState({
                impersonatedBy: null,
                impersonationWrites: true,
            })
        ).toEqual({
            impersonating: false,
            writesEnabled: false,
            readOnly: false,
            impersonatedBy: null,
        })
    })

    it('treats a named impersonator as read-only by default', () => {
        expect(
            impersonationState({
                impersonatedBy: 'admin-1',
                impersonationWrites: false,
            })
        ).toEqual({
            impersonating: true,
            writesEnabled: false,
            readOnly: true,
            impersonatedBy: 'admin-1',
        })
    })

    it('enables writes only for the explicit server flag', () => {
        expect(
            impersonationState({
                impersonatedBy: 'admin-1',
                impersonationWrites: true,
            })
        ).toMatchObject({
            impersonating: true,
            writesEnabled: true,
            readOnly: false,
        })
    })

    it('does not invent an impersonator from an empty id', () => {
        expect(impersonationState({ impersonatedBy: '' })).toMatchObject({
            impersonating: false,
            readOnly: false,
        })
    })
})
