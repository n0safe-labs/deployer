import z from 'zod/v4'

/**
 * The resource an API key is limited to.
 *
 * A platform key acts across the owner's whole account. A project or environment
 * key is LABELLED with the scope it was minted for, so a CI key for `web`/`prod`
 * is distinguishable from the account's personal key in the list and the audit
 * log. Scope never widens capability: the key is still capped by `role`, ranked
 * below the caller's own.
 */
export const apiKeyScopeSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('platform') }),
    z.object({
        type: z.literal('project'),
        projectId: z.string().min(1),
    }),
    z.object({
        type: z.literal('environment'),
        projectId: z.string().min(1),
        environmentId: z.string().min(1),
    }),
])
export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>

/**
 * One API key as a READ returns it (`AUTH-021`).
 *
 * There is deliberately no `key`: the raw value exists only in the create response, because Better Auth stores a
 * SHA-256 digest and can never answer with the secret again.
 *
 * `role` is the key's capability CEILING: the key authenticates as its owner restricted to this role's permissions, and
 * `permissions` is that role's catalogue strings at the time of reading. Storing the role — not an arbitrary permission
 * list — is what makes the ceiling enforceable by the same gate that guards a session.
 */
export const apiKeySchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The recognisable prefix Better Auth keeps (`dk_abc…`), never the secret. */
    start: z.string().nullable(),
    role: z.string(),
    permissions: z.array(z.string()),
    /** The project/environment label this credential was minted for. */
    scope: apiKeyScopeSchema,
    /** Canonical CIDR allowlist (`H06`); empty means no IP restriction. */
    ipAllowlist: z.array(z.string()),
    /** Rotation lineage. Both ends are kept so an operator can follow one replacement. */
    rotatedFromId: z.string().nullable(),
    rotatedToId: z.string().nullable(),
    /** End of the dual-key overlap: when this old key stops authenticating. */
    rotationEndsAt: z.coerce.date().nullable(),
    expiresAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    lastUsedAt: z.coerce.date().nullable(),
    enabled: z.boolean(),
    /** Set by a soft revoke; a revoked key never authenticates even before its expiry. */
    revokedAt: z.coerce.date().nullable(),
})

export type ApiKey = z.infer<typeof apiKeySchema>
