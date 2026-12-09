import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { environmentVariableOps } from './shared'

/**
 * POST /projects/{id}/environments/{environmentId}/variables/{variableId}/rotate-scheduled
 *
 * The system-actor door for a scheduled rotation. Unlike the user-facing
 * `rotate`, the body carries NO value: the project generates a new secret
 * server-side and stores it through the same generation path. The answer names
 * the key and the instant, never the secret — the runtime only records a lease.
 *
 * It is registered on the project contract so the runtime can call it with a
 * signed `aud: project` claim; no browser session may reach it.
 */
export const projectRotateEnvironmentVariableScheduledContract =
    environmentVariableOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/${p('id', z.uuid())}/environments/${p(
                            'environmentId',
                            z.uuid()
                        )}/variables/${p('variableId', z.uuid())}/rotate-scheduled`
                )
                .body(
                    z
                        .object({
                            /** Replace a still-pending previous generation. */
                            retirePrevious: z.boolean().optional(),
                        })
                        .strict()
                        .optional()
                )
        )
        .output(
            z.object({
                variableId: z.uuid(),
                rotatedAt: z.string(),
                /** The variable's name, so the run row can say what changed. */
                key: z.string(),
            })
        )
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
