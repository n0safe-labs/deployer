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
    withOwnerRow,
} from './team'

describe('team helpers', () => {
    it('derives pending vs active from acceptedAt', () => {
        expect(memberState({ acceptedAt: null })).toBe('pending')
        expect(memberState({ acceptedAt: '2026-01-01T00:00:00Z' })).toBe(
            'active'
        )
    })

    it('counts the owner from ownerId, not from a collaborator row', () => {
        // The owner normally has no membership row at all.
        const members = [{ role: 'viewer', userId: 'u2' }]
        expect(countOwners('u1', members)).toBe(1)
    })

    it('counts a transferred owner row once, alongside its ownerId', () => {
        const members = [
            { role: 'owner', userId: 'u1' },
            { role: 'maintainer', userId: 'u2' },
        ]
        expect(countOwners('u1', members)).toBe(1)
    })

    it('counts a legacy collaborator owner when it is a different person', () => {
        const members = [{ role: 'owner', userId: 'u2' }]
        expect(countOwners('u1', members)).toBe(2)
    })

    it('flags the sole owner', () => {
        const owner = { role: 'owner', userId: 'u1' }
        expect(isSoleOwner(owner, countOwners('u1', []))).toBe(true)
        expect(isSoleOwner(owner, 2)).toBe(false)
        expect(isSoleOwner({ role: 'viewer' }, 1)).toBe(false)
    })

    it('composes the owner row when the owner has no collaborator row', () => {
        const members = [
            {
                id: 'c1',
                userId: 'u2',
                role: 'viewer' as const,
                invitedAt: '2026-01-02T00:00:00Z',
                acceptedAt: null,
            },
        ]
        const rows = withOwnerRow(
            { id: 'p1', ownerId: 'u1', createdAt: '2026-01-01T00:00:00Z' },
            members
        )

        expect(rows.map((row) => row.userId)).toEqual(['u1', 'u2'])
        expect(rows[0]).toMatchObject({ role: 'owner' })
        // The invitation is still pending; the owner is the one with access.
        expect(memberState(rows[0]!)).toBe('active')
        expect(memberState(rows[1]!)).toBe('pending')
    })

    it('never renders the owner twice', () => {
        const members = [
            {
                id: 'c1',
                userId: 'u1',
                role: 'owner' as const,
                invitedAt: 'x',
                acceptedAt: 'x',
            },
        ]
        const rows = withOwnerRow(
            { id: 'p1', ownerId: 'u1', createdAt: 'x' },
            members
        )
        expect(rows).toHaveLength(1)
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
        expect(memberIdentity('u3', index).name).toBe('Unknown person')
        expect(memberIdentity('missing', index)).toEqual({
            name: 'Unknown person',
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
