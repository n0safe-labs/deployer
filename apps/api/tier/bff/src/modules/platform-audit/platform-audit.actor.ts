import type { PlatformAuditActor } from './services/platform-audit.service'

/**
 * The audit actor a request writes as.
 *
 * A display name is preferred, then the address, then the id: the row exists to
 * answer "who", and an id is the last resort rather than the first. The user id
 * is kept separately because retention/hold rows store it as `created_by` /
 * `updated_by`.
 */
export function platformAuditActor(
    user: {
        readonly id: string
        readonly name?: string | null
        readonly email?: string | null
        readonly role?: string | null
    },
    options?: { readonly organizationIds?: readonly string[] }
): PlatformAuditActor {
    const name = user.name?.trim() ?? ''
    return {
        userId: user.id,
        label: name !== '' ? name : (user.email ?? user.id),
        role: user.role ?? null,
        organizationIds: options?.organizationIds ?? [],
    }
}
