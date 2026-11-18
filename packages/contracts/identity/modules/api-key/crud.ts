import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { apiKeySchema } from './schema'

const apiKeyOps = standard.zod(apiKeySchema, 'apiKey')

/** Longest a key may live. Short enough that a forgotten CI key stops working on its own. */
export const API_KEY_MAX_EXPIRY_DAYS = 365

const createBody = z.object({
    name: z.string().min(1).max(80),
    /** The capability ceiling: a platform role ranked strictly below the caller's own. */
    role: z.string().min(2).max(32),
    /** Operator-chosen lifetime, in days. */
    expiresInDays: z.coerce.number().int().min(1).max(API_KEY_MAX_EXPIRY_DAYS),
})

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
    .input(z.object({}))
    .output(z.object({ data: z.array(apiKeySchema) }))
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke one of the caller's keys. The row is deleted, so the key stops authenticating immediately. */
export const apiKeyRevokeContract = apiKeyOps
    .delete()
    .path('/api-keys/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('API keys')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
