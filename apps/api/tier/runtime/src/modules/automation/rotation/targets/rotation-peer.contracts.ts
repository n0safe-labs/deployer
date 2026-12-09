import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { route } from '@deployer/orpc-utils/builder'

/**
 * The two PEER procedures a rotation adapter calls, declared locally.
 *
 * ── WHY THEY ARE DECLARED HERE ─────────────────────────────────────────────
 * A service imports only its own contract package. The runtime does not depend
 * on `@deployer/project-contracts` or `@deployer/identity-contracts`; adding
 * those dependencies is an integration decision (it changes `package.json` and
 * the lockfile), so this file carries the exact wire shape instead:
 *
 *  - project: `POST /projects/{id}/environments/{environmentId}/variables/
 *    {variableId}/rotate-scheduled` — the project generates and stores the new
 *    value; the answer is the key and timestamp, NEVER the secret.
 *  - identity: `POST /api-keys/{id}/rotate-scheduled` — returns the replacement
 *    key material exactly once; the runtime seals it into the lease.
 *
 * Both paths, params and bodies must stay byte-for-byte equal to the owning
 * contract. When the integration note says "replace with the shared contract",
 * do that and delete this file; until then this is the only duplication.
 */

export const projectScheduledRotationContract = oc.router({
    rotateEnvironmentVariableScheduled: route({
        method: 'POST',
        path: '/projects/{id}/environments/{environmentId}/variables/{variableId}/rotate-scheduled',
    })
        .input((b) =>
            b
                .params(
                    z.object({
                        id: z.uuid(),
                        environmentId: z.uuid(),
                        variableId: z.uuid(),
                    })
                )
                .body(
                    z
                        .object({
                            retirePrevious: z.boolean().optional(),
                        })
                        .optional()
                )
        )
        .output(
            z.object({
                variableId: z.uuid(),
                rotatedAt: z.string(),
                key: z.string(),
            })
        )
        .build(),
})

export type ProjectScheduledRotationContract =
    typeof projectScheduledRotationContract

export const identityScheduledRotationContract = oc.router({
    rotateScheduled: route({
        method: 'POST',
        path: '/api-keys/{id}/rotate-scheduled',
    })
        .input((b) =>
            b
                .params(z.object({ id: z.string().min(1) }))
                .body(z.object({}).optional())
        )
        .output(
            z.object({
                apiKey: z.object({
                    id: z.string(),
                    expiresAt: z.string().nullable(),
                }),
                key: z.string(),
                rotated: z.object({
                    id: z.string(),
                    expiresAt: z.string().nullable(),
                }),
            })
        )
        .build(),
})

export type IdentityScheduledRotationContract =
    typeof identityScheduledRotationContract
