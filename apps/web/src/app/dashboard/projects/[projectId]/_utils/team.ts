/** Pure helpers for the project team page. */

interface MemberLike {
    role: string
    acceptedAt: string | null
}

/** A member who has not accepted yet is a pending invitation, not an active member. */
export function memberState(
    member: Pick<MemberLike, 'acceptedAt'>
): 'active' | 'pending' {
    return member.acceptedAt ? 'active' : 'pending'
}

export function countOwners(
    members: readonly Pick<MemberLike, 'role'>[]
): number {
    return members.filter((m) => m.role === 'owner').length
}

/** The last remaining owner can be neither demoted nor removed. */
export function isSoleOwner(
    member: Pick<MemberLike, 'role'>,
    ownerCount: number
): boolean {
    return member.role === 'owner' && ownerCount <= 1
}

/**
 * Undo window for a completed membership change (WEB-114). Ten seconds: long
 * enough to catch a misclick, short enough that a role grant is not quietly
 * reversible long after the fact.
 */
export const UNDO_WINDOW_MS = 10_000

export interface UndoDecision {
    canUndo: boolean
    /** One sentence naming exactly what Undo does, or why it is impossible. */
    explanation: string
}

/**
 * The inverse of a role change is the previous role through the same
 * `updateCollaborator` mutation. Ownership is never grantable through a role
 * patch, so an owner row is not something this action can restore.
 */
export function roleChangeUndo(
    previousRole: string,
    newRole: string
): UndoDecision {
    if (previousRole === newRole)
        return {
            canUndo: false,
            explanation: `The role is already ${newRole}; there is nothing to undo.`,
        }
    if (previousRole === 'owner')
        return {
            canUndo: false,
            explanation:
                'Ownership is not grantable through a role change, so the owner role cannot be restored here.',
        }
    return {
        canUndo: true,
        explanation: `Undo puts ${previousRole} back, replacing ${newRole}.`,
    }
}

/**
 * Revoking a pending invite deletes the collaborator row. The invite API can
 * re-create it only from the person's email (`inviteCollaborator` takes
 * `{email, role}`), so Undo is offered only when the page resolved one.
 *
 * ponytail: per-invite permission overrides are not restored — the invite
 * dialog never sets them, so today they are always null. Carry them once an
 * invite form exposes them.
 */
export function inviteRevokeUndo(input: {
    email: string | null
    role: string
}): UndoDecision {
    const email = input.email?.trim() ?? ''
    if (email === '')
        return {
            canUndo: false,
            explanation:
                'This invite cannot be restored from here — send a new invitation from Invite member.',
        }
    if (input.role === 'owner')
        return {
            canUndo: false,
            explanation:
                'Owner invites are not re-creatable through the invite API, so this one cannot be restored.',
        }
    return {
        canUndo: true,
        explanation: `Undo re-sends the ${input.role} invitation to ${email}.`,
    }
}

export function undoExpiresAt(
    now: number,
    windowMs: number = UNDO_WINDOW_MS
): number {
    return now + windowMs
}

/** False at and after the deadline: a dismissed toast must not undo later. */
export function undoWindowOpen(expiresAt: number, now: number): boolean {
    return now < expiresAt
}

/** "3 members (1 pending invite)" */
export function memberSummary(
    members: readonly Pick<MemberLike, 'acceptedAt'>[]
): string {
    const pending = members.filter((m) => memberState(m) === 'pending').length
    const base = `${String(members.length)} ${members.length === 1 ? 'member' : 'members'}`
    return pending > 0
        ? `${base} (${String(pending)} pending ${pending === 1 ? 'invite' : 'invites'})`
        : base
}

/**
 * A collaborator row carries `userId` only, so the team page resolves names from
 * the user list WHEN the caller may read it (`user:list`). The fallback is a
 * label, never the raw id: an id is not an identity, and showing one leaks an
 * internal handle where a person's name belongs.
 */
export const FALLBACK_MEMBER_NAME = 'Teammate'

export interface MemberProfileLike {
    id: string
    name?: string | null
    email?: string | null
    image?: string | null
}

export interface MemberIdentity {
    name: string
    email: string | null
    image: string | null
}

export function memberIdentities(
    users: readonly MemberProfileLike[]
): ReadonlyMap<string, MemberIdentity> {
    const index = new Map<string, MemberIdentity>()
    for (const user of users) {
        const email = user.email?.trim() ?? null
        const name = user.name?.trim()
        index.set(user.id, {
            name:
                name !== undefined && name !== ''
                    ? name
                    : (email ?? FALLBACK_MEMBER_NAME),
            email: email === '' ? null : email,
            image: user.image ?? null,
        })
    }
    return index
}

export function memberIdentity(
    userId: string,
    index: ReadonlyMap<string, MemberIdentity>
): MemberIdentity {
    return (
        index.get(userId) ?? {
            name: FALLBACK_MEMBER_NAME,
            email: null,
            image: null,
        }
    )
}

/** "Ada Lovelace" → "AL"; a single word or an empty label still yields one character. */
export function memberInitials(name: string): string {
    const [first, ...rest] = name.trim().split(/\s+/).filter(Boolean)
    if (!first) return '?'
    const last = rest.at(-1) ?? ''
    return `${first[0] ?? ''}${last[0] ?? ''}`.toUpperCase()
}
