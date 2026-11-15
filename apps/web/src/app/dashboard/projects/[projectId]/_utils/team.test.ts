import { describe, expect, it } from 'vitest'

import {
    UNDO_WINDOW_MS,
    countOwners,
    inviteRevokeUndo,
    isSoleOwner,
    memberIdentities,
    memberIdentity,
    memberInitials,
    memberState,
    memberSummary,
    roleChangeUndo,
    undoExpiresAt,
    undoWindowOpen,
} from './team'

describe('team helpers', () => {
    it('derives pending vs active from acceptedAt', () => {
        expect(memberState({ acceptedAt: null })).toBe('pending')
        expect(memberState({ acceptedAt: '2026-01-01T00:00:00Z' })).toBe(
            'active'
        )
    })

    it('counts owners and flags the sole owner', () => {
        const members = [{ role: 'owner' }, { role: 'viewer' }]
        expect(countOwners(members)).toBe(1)
        expect(isSoleOwner(members[0]!, 1)).toBe(true)
        expect(isSoleOwner(members[0]!, 2)).toBe(false)
        expect(isSoleOwner(members[1]!, 1)).toBe(false)
    })

    it('summarises members and pending invites', () => {
        expect(memberSummary([{ acceptedAt: 'x' }])).toBe('1 member')
        expect(memberSummary([{ acceptedAt: 'x' }, { acceptedAt: null }])).toBe(
            '2 members (1 pending invite)'
        )
    })

    it('resolves names and falls back to email, never the raw id', () => {
        const index = memberIdentities([
            { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' },
            { id: 'u2', name: null, email: 'grace@example.com' },
            { id: 'u3' },
        ])
        expect(memberIdentity('u1', index)).toEqual({
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            image: null,
        })
        expect(memberIdentity('u2', index).name).toBe('grace@example.com')
        expect(memberIdentity('u3', index).name).toBe('Teammate')
        expect(memberIdentity('missing', index)).toEqual({
            name: 'Teammate',
            email: null,
            image: null,
        })
    })

    it('derives initials from a display name', () => {
        expect(memberInitials('Ada Lovelace')).toBe('AL')
        expect(memberInitials('grace@example.com')).toBe('G')
        expect(memberInitials('  ')).toBe('?')
    })

    it('offers role undo only for a grantable previous role', () => {
        const undo = roleChangeUndo('maintainer', 'viewer')
        expect(undo.canUndo).toBe(true)
        expect(undo.explanation).toContain('maintainer')
        expect(undo.explanation).toContain('viewer')

        expect(roleChangeUndo('viewer', 'viewer').canUndo).toBe(false)
        expect(roleChangeUndo('owner', 'viewer').canUndo).toBe(false)
    })

    it('offers invite undo only when the API has what it needs to re-create it', () => {
        expect(
            inviteRevokeUndo({ email: 'ada@example.com', role: 'deployer' })
                .canUndo
        ).toBe(true)
        expect(
            inviteRevokeUndo({ email: 'ada@example.com', role: 'deployer' })
                .explanation
        ).toContain('ada@example.com')

        const unknownEmail = inviteRevokeUndo({ email: null, role: 'viewer' })
        expect(unknownEmail.canUndo).toBe(false)
        expect(unknownEmail.explanation).toContain('cannot be restored')

        expect(
            inviteRevokeUndo({ email: 'ada@example.com', role: 'owner' })
                .canUndo
        ).toBe(false)
    })

    it('expires the undo window at ten seconds', () => {
        const start = 1_000
        const expiresAt = undoExpiresAt(start)
        expect(expiresAt).toBe(start + UNDO_WINDOW_MS)
        expect(undoWindowOpen(expiresAt, start + UNDO_WINDOW_MS - 1)).toBe(true)
        expect(undoWindowOpen(expiresAt, start + UNDO_WINDOW_MS)).toBe(false)
        expect(undoWindowOpen(expiresAt, start + UNDO_WINDOW_MS + 1)).toBe(
            false
        )
    })
})
