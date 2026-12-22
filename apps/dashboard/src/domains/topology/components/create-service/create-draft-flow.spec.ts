import { describe, expect, it } from 'vitest'

import {
    draftSetupFor,
    shouldMarkLegacyLocalDraft,
    usesServerDrafts,
} from './draft-request'

describe('create-service draft flow helper', () => {
    it('sends draft setup on project-backed creates and omits it for ready services', () => {
        const intent = { kind: 'any-service' as const }
        expect(draftSetupFor(['group.backed'], intent)).toEqual({
            unmet: ['group.backed'],
            intent,
        })
        expect(draftSetupFor([], intent)).toBeUndefined()
        expect(usesServerDrafts('proj-1')).toBe(true)
        expect(usesServerDrafts(null)).toBe(false)
    })

    it('marks legacy localStorage only for blocked project-less groups', () => {
        expect(shouldMarkLegacyLocalDraft(null, 2)).toBe(true)
        expect(shouldMarkLegacyLocalDraft('proj-1', 2)).toBe(false)
        expect(shouldMarkLegacyLocalDraft(null, 0)).toBe(false)
    })
})
