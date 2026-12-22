import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { apiKeySchema, apiKeyScopeSchema } from './schema'

const apiKeyOps = standard.zod(apiKeySchema, 'apiKey')

/** Longest a key may live. Short enough that a forgotten CI key stops working on its own. */
export const API_KEY_MAX_EXPIRY_DAYS = 365

/** Longest dual-key overlap a rotation may ask for. */
export const API_KEY_MAX_OVERLAP_HOURS = 72

/** The overlap a rotation uses when the caller does not choose one. */
export const API_KEY_DEFAULT_OVERLAP_HOURS = 24

const createBody = z
    .object({
        name: z.string().min(1).max(80),
        /** The capability ceiling: a platform role ranked strictly below the caller's own. */
        role: z.string().min(2).max(32),
        /** Operator-chosen lifetime, in days. */
        expiresInDays: z.coerce
            .number()
            .int()
            .min(1)
            .max(API_KEY_MAX_EXPIRY_DAYS),
        /**
         * The project/environment the key is for. Absent = the whole account.
         * Scope only LABELS the credential; the role is still the ceiling.
         */
        scope: apiKeyScopeSchema.optional(),
        /**
         * Source-address allowlist (`H06`): exact IPs or CIDRs (canonicalized by the service).
         * Absent or `[]` means no network restriction.
         */
        ipAllowlist: z.array(z.string()).optional(),
    })
    .strict()

/**
 * Mint a key (`AUTH-021`).
 *
 * The answer carries the raw key ONCE. The server — not the browser — writes the permissions, because Better Auth
 * refuses `permissions` on a client request and a key that cannot be narrowed is the defect this closes.
 */
export const apiKeyCreateContract = apiKeyOps
    .create()
    .path('/api-keys')
    .input((b) => b.body(createBody))
    .output(
        z.object({
            apiKey: apiKeySchema,
            /** Shown once; never retrievable again. */
            key: z.string(),
        })
    )
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The caller's own keys. Tokens are never included. */
export const apiKeyListContract = apiKeyOps
    .list()
    .path('/api-keys')
    .input(
        z.object({
            /** Narrow the list to one labelled scope. Absent = every scope. */
            scopeType: z
                .enum(['platform', 'project', 'environment'])
                .optional(),
            scopeId: z.string().min(1).optional(),
        })
    )
    .output(z.object({ data: z.array(apiKeySchema) }))
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Rename one of the caller's keys without touching its secret, ceiling or lifetime. */
export const apiKeyRenameContract = apiKeyOps
    .update({ idFieldName: 'id', idSchema: z.string().min(1) })
    .path('/api-keys/{id}')
    .input((b) =>
        b.params(z.object({ id: z.string().min(1) })).body(
            z
                .object({
                    name: z.string().trim().min(1).max(80),
                })
                .strict()
        )
    )
    .output(apiKeySchema)
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Rotate a key: mint its replacement with the same role and scope, and keep the
 * old key authenticating until the overlap window closes.
 *
 * The old key's expiry is capped at `now + overlapHours`, so the window is
 * enforced by the same expiry check every request already goes through.
 */
export const apiKeyRotateContract = apiKeyOps
    .create()
    .path('/api-keys/{id}/rotate')
    .input((b) =>
        b.params(z.object({ id: z.string().min(1) })).body(
            z
                .object({
                    /** The replacement's lifetime; defaults to the old key's remaining lifetime. */
                    expiresInDays: z.coerce
                        .number()
                        .int()
                        .min(1)
                        .max(API_KEY_MAX_EXPIRY_DAYS)
                        .optional(),
                    /** How long both keys authenticate. Default 24h; max 72h. */
                    overlapHours: z.coerce
                        .number()
                        .int()
                        .min(1)
                        .max(API_KEY_MAX_OVERLAP_HOURS)
                        .optional(),
                    /**
                     * Optional allowlist override for the replacement (`H06`). Absent keeps the old
                     * key's allowlist; `[]` clears it on the replacement. The old key keeps its own
                     * allowlist during the overlap window.
                     */
                    ipAllowlist: z.array(z.string()).optional(),
                })
                .strict()
                .optional()
        )
    )
    .output(
        z.object({
            apiKey: apiKeySchema,
            /** The replacement's raw key, shown once. */
            key: z.string(),
            /** The old key, as it now reads (its expiry capped to the overlap end). */
            rotated: apiKeySchema,
        })
    )
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke one of the caller's keys. The row is soft-disabled, so it stops authenticating immediately. */
export const apiKeyRevokeContract = apiKeyOps
    .delete()
    .path('/api-keys/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The SYSTEM-ACTOR rotation (`B09`): a scheduled policy rotates a key that has
 * no user present. It bypasses step-up — there is no session to step up — but
 * keeps the revoked/expired checks and re-validates the key's role ceiling, and
 * it answers with the replacement material exactly once so the runtime can seal
 * it into a lease.
 *
 * No browser session may reach it: the handler is guarded by
 * `requireSystemActor('identity')`, and the claim's `aud` is what prevents a
 * token minted for another service from replaying here.
 */
export const apiKeyRotateScheduledContract = apiKeyOps
    .create()
    .path('/api-keys/{id}/rotate-scheduled')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(z.object({}).strict().optional())
    )
    .output(
        z.object({
            apiKey: apiKeySchema,
            /** The replacement's raw key, shown once to the runtime and sealed into its lease. */
            key: z.string(),
            /** The old key, as it now reads (its expiry capped to the overlap end). */
            rotated: apiKeySchema,
        })
    )
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
