import z from 'zod/v4'

import { userSchema } from '@deployer/contracts-entities'
import {
    route,
    standard,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'
import { apiKeySchema } from '../api-key/schema'
import { subscriptionSchema } from '../push/getSubscriptions'

const userOps = standard.zod(userSchema, 'user')

/**
 * Change a user's platform role.
 *
 * The body accepts any role NAME (`roles` are rows, so a deployment can add one); the service refuses a name the
 * catalogue does not hold, and it ends the target's sessions: a session carries the role, so it cannot outlive a change.
 */
export const userSetRoleContract = userOps
    .create()
    .path('/{id}/role')
    .input((b) =>
        b
            .params(z.object({ id: userSchema.shape.id }))
            .body(z.object({ role: userSchema.shape.role.unwrap() }))
    )
    .output(userSchema)
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Ban or unban a user. Banning ends their credentials. */
export const userSetBannedContract = userOps
    .create()
    .path('/{id}/ban')
    .input((b) =>
        b
            .params(z.object({ id: userSchema.shape.id }))
            .body(z.object({ banned: z.boolean() }))
    )
    .output(userSchema)
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** End every credential (sessions and API keys) a user holds. */
export const userRevokeSessionsContract = userOps
    .create()
    .path('/{id}/revoke-sessions')
    // A POST with nothing to send. Declared explicitly: `.create()` otherwise
    // defaults the body to the entity, which no caller can supply here.
    .input((b) =>
        b.params(z.object({ id: userSchema.shape.id })).body(z.object({}))
    )
    .output(z.object({ revoked: z.literal(true) }))
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Set a temporary password for another account (`AUTH-015`).
 *
 * The path for a deployment with no mail transport: an administrator hands the person a password out of band. It ends
 * every session the target holds — a password change that leaves a live session is not a change.
 */
export const userSetPasswordContract = userOps
    .create()
    .path('/{id}/password')
    .input((b) =>
        b
            .params(z.object({ id: userSchema.shape.id }))
            .body(z.object({ password: z.string().min(8).max(128) }))
    )
    .output(z.object({ updated: z.literal(true) }))
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One session of a user, as an operator sees it: no token — that is credential material. */
export const userSessionSchema = z.object({
    id: z.string(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    impersonatedBy: z.string().nullable(),
})

/** Every session a user holds, newest first (`session:list`). */
export const userSessionsListContract = userOps
    .read({ idFieldName: 'id', idSchema: userSchema.shape.id })
    .path('/{id}/sessions')
    .input((b) => b.params(z.object({ id: userSchema.shape.id })))
    .output(z.object({ data: z.array(userSessionSchema) }))
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** End ONE session (`session:revoke`), with a passkey proof — it may be the session an intruder is using. */
export const userSessionRevokeContract = userOps
    .delete()
    .path('/{id}/sessions/{sessionId}')
    .input((b) =>
        b.params(
            z.object({ id: userSchema.shape.id, sessionId: z.string().min(1) })
        )
    )
    .output(z.object({ revoked: z.literal(true) }))
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Everything a DSAR export needs from identity, for ONE subject.
 *
 * This is an ADMIN read: it exists because the self-scoped API-key and notification
 * procedures cannot answer for another account. It never returns credential material:
 * sessions have no token, API keys carry their recognisable prefix only, and push
 * subscriptions have no encryption keys.
 */
export const userDsarSubjectContract = route({
    method: 'GET',
    path: '/{id}/dsar',
    summary: 'Read a subject account for a DSAR export',
})
    .input((b) => b.params(z.object({ id: userSchema.shape.id })))
    .output(
        z.object({
            account: userSchema,
            sessions: z.array(userSessionSchema),
            apiKeys: z.array(apiKeySchema),
            pushSubscriptions: z.array(subscriptionSchema),
        })
    )
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Anonymise an account for a DSAR erasure (`B07`).
 *
 * The row id is KEPT: retained audit rows reference it, and deleting the row would
 * cascade away the referent of evidence the platform is required to keep. Email, name
 * and image are replaced; sessions, API keys, passkeys, OAuth/credential accounts,
 * VAPID keys and tenant memberships are removed. The caller (BFF) has already decided
 * the request is allowed and recorded the DSAR row.
 */
export const userAnonymizeContract = route({
    method: 'POST',
    path: '/{id}/anonymize',
    summary: 'Anonymise an account for a DSAR erasure',
})
    .input((b) =>
        b.params(z.object({ id: userSchema.shape.id })).body(
            z.object({
                reason: z.string().trim().min(1).max(2000),
            })
        )
    )
    .output(
        z.object({
            anonymized: z.literal(true),
            userId: z.string(),
            sessions: z.number().int().nonnegative(),
            apiKeys: z.number().int().nonnegative(),
            passkeys: z.number().int().nonnegative(),
            memberships: z.number().int().nonnegative(),
        })
    )
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
