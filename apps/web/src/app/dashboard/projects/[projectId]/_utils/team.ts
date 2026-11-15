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
