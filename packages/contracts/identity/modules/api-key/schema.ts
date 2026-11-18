import z from 'zod/v4'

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
    expiresAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    lastUsedAt: z.coerce.date().nullable(),
    enabled: z.boolean(),
})

export type ApiKey = z.infer<typeof apiKeySchema>
