import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only app-instance lifecycle hosted by fleet.
 *
 * Token hashes never leave the service: every returned instance is sanitized.
 * A raw token appears only in the create output (minted once) and in the
 * verify/heartbeat inputs; fleet hashes it before touching the table.
 */

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const fleetAppInstanceSchema = z.object({
    id: z.uuid(),
    label: z.string().min(1).max(300),
    kind: z.enum(['managed', 'external']),
    status: z.enum(['active', 'stale', 'revoked']),
    createdByUserId: z.string().nullable(),
    lastSeenAt: z.coerce.date(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const fleetAppInstanceCreateInputSchema = z.object({
    label: z.string().min(1).max(300),
    kind: z.enum(['managed', 'external']),
    createdByUserId: z.string().max(300).nullable().optional(),
})

export const fleetAppInstanceCreateOutputSchema = z.object({
    instanceId: z.uuid(),
    appToken: z.string().min(1),
})

export const fleetAppInstanceVerifyInputSchema = z.object({
    rawToken: z.string().min(1).max(500),
})

export const fleetAppInstanceHeartbeatInputSchema = z.object({
    rawToken: z.string().min(1).max(500),
})

export const fleetAppInstanceHeartbeatOutputSchema = z.object({
    lastSeenAt: z.coerce.date().nullable(),
})

export const fleetAppInstanceListOutputSchema = z.object({
    instances: z.array(fleetAppInstanceSchema),
})

export const fleetAppInstanceRevokeInputSchema = z.object({
    instanceId: z.uuid(),
})

export const fleetAppInstanceRevokeOutputSchema = z.object({
    revoked: z.boolean(),
})

export const fleetAppInstanceSweepInputSchema = z.object({
    now: z.coerce.date().optional(),
})

const okOutputSchema = z.object({ ok: z.literal(true) })

export const fleetAppInstanceInternalContract = oc
    .meta(
        openapi({
            tags: ['Fleet app instances (internal)'],
            prefix: '/internal/fleet/app-instances',
        })
    )
    .router({
        create: standard
            .zod(
                fleetAppInstanceCreateOutputSchema,
                'fleetAppInstanceCreate'
            )
            .create()
            .path('/create')
            .input((b) => b.body(fleetAppInstanceCreateInputSchema))
            .output(fleetAppInstanceCreateOutputSchema)
            .errors(errors)
            .build(),
        verifyByToken: standard
            .zod(fleetAppInstanceSchema, 'fleetAppInstanceVerify')
            .create()
            .path('/verify')
            .input((b) => b.body(fleetAppInstanceVerifyInputSchema))
            .output(fleetAppInstanceSchema.nullable())
            .errors(errors)
            .build(),
        heartbeat: standard
            .zod(
                fleetAppInstanceHeartbeatOutputSchema,
                'fleetAppInstanceHeartbeat'
            )
            .create()
            .path('/heartbeat')
            .input((b) => b.body(fleetAppInstanceHeartbeatInputSchema))
            .output(fleetAppInstanceHeartbeatOutputSchema)
            .errors(errors)
            .build(),
        list: standard
            .zod(fleetAppInstanceListOutputSchema, 'fleetAppInstanceList')
            .create()
            .path('/list')
            .input((b) => b.body(z.object({})))
            .output(fleetAppInstanceListOutputSchema)
            .errors(errors)
            .build(),
        revoke: standard
            .zod(
                fleetAppInstanceRevokeOutputSchema,
                'fleetAppInstanceRevoke'
            )
            .create()
            .path('/revoke')
            .input((b) => b.body(fleetAppInstanceRevokeInputSchema))
            .output(fleetAppInstanceRevokeOutputSchema)
            .errors(errors)
            .build(),
        sweepStale: standard
            .zod(okOutputSchema, 'fleetAppInstanceSweep')
            .create()
            .path('/sweep')
            .input((b) => b.body(fleetAppInstanceSweepInputSchema))
            .output(okOutputSchema)
            .errors(errors)
            .build(),
        findManaged: standard
            .zod(fleetAppInstanceSchema, 'fleetAppInstanceFindManaged')
            .create()
            .path('/find-managed')
            .input((b) => b.body(z.object({})))
            .output(fleetAppInstanceSchema.nullable())
            .errors(errors)
            .build(),
    })

export type FleetAppInstanceInternalContract =
    typeof fleetAppInstanceInternalContract
