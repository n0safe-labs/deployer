import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Operator members and time-boxed admissions (C3, NET-075).
 *
 * A node admission is a normal member. An operator admission is a laptop: it reaches the mesh and the private console
 * for a while, never takes swarm work, and disappears on its own when `expiresAt` passes. Every member evaluates the
 * same fields against its own clock, so an expired admission is refused even if no one is around to revoke it.
 */

export const meshAdmissionKindSchema = z.enum(['node', 'operator'])
export type MeshAdmissionKind = z.infer<typeof meshAdmissionKindSchema>

/**
 * What an operator may reach, as resource names: `mesh` (the overlay itself), `lane:private`, `console`, `service:<id>`
 * or `port:<n>`. A node admission is not scoped: it runs swarm work and needs everything. The grammar is deliberately
 * narrow so a future policy (NET-082) can enforce a list instead of parsing prose.
 */
export const MESH_ADMISSION_SCOPE_PATTERN =
    /^(mesh|console|lane:[a-z0-9][a-z0-9._-]*|service:[a-z0-9][a-z0-9._-]*|port:[1-9][0-9]{0,4})$/

export const meshAdmissionScopeEntrySchema = z
    .string()
    .max(128)
    .regex(MESH_ADMISSION_SCOPE_PATTERN, 'not an admission scope')

/** At most 32 resources per admission: a scope is a short allowlist, not a policy language. */
export const meshAdmissionScopeSchema = z
    .array(meshAdmissionScopeEntrySchema)
    .max(32)
    .default([])

export const meshAdmissionSchema = z.object({
    /** The member's mesh node id (the id its agent generated, or the one it adopted on join). */
    nodeId: z.string().min(1).max(256),
    kind: meshAdmissionKindSchema,
    scope: meshAdmissionScopeSchema,
    issuedAt: z.number().int().nonnegative(),
    /** Epoch ms; null means no expiry (a node admission, or a guest with no time box). */
    expiresAt: z.number().int().nonnegative().nullable(),
    /** The member that issued it. */
    issuer: z.string().max(256).default(''),
})

export type MeshAdmission = z.infer<typeof meshAdmissionSchema>

/** The admission fields an agent publishes about itself in the roster view: the node id is the agent's own. */
export const agentAdmissionSchema = meshAdmissionSchema.omit({ nodeId: true })
export type AgentAdmission = z.infer<typeof agentAdmissionSchema>

export const meshAdmissionActionSchema = z.enum([
    'issue',
    'redeem',
    'expire',
    'revoke',
])
export type MeshAdmissionAction = z.infer<typeof meshAdmissionActionSchema>

/** One line of the admissions audit. It mirrors the signed roster trail (NET-078): an expiry is derived, never rewritten. */
export const meshAdmissionEventSchema = z.object({
    at: z.number().int().nonnegative(),
    action: meshAdmissionActionSchema,
    /** The token (`token:<jti>`) on issue, the member id on redeem/revoke/expire. */
    subject: z.string().max(512),
    /** The member that performed the action, or `system` for a derived expiry. */
    actor: z.string().max(256),
})

export type MeshAdmissionEvent = z.infer<typeof meshAdmissionEventSchema>

export const meshAdmissionsOutput = z.object({
    admissions: z.array(meshAdmissionSchema),
    events: z.array(meshAdmissionEventSchema),
})

export type MeshAdmissionsOutput = z.infer<typeof meshAdmissionsOutput>

const meshAdmissionsOps = standard.zod(meshAdmissionsOutput, 'meshAdmissions')

/** Every admission this agent knows of, and the audit trail it holds for them. Admin door: it names who is a member. */
export const meshAdmissionsContract = meshAdmissionsOps
    .list()
    .path('/admissions')
    .input(z.object({}))
    .output(meshAdmissionsOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshDescribeAdmissionInput = z.object({
    token: z.string().min(1).max(4096),
})

export const meshDescribeAdmissionOutput = z.object({
    /** Null when the token is not this swarm's, has expired or was revoked. */
    admission: z
        .object({
            kind: meshAdmissionKindSchema,
            scope: meshAdmissionScopeSchema,
            /** Epoch ms; the admission's own deadline. */
            expiresAt: z.number().int().nonnegative(),
            /** The member that issued the token. */
            issuer: z.string().max(256),
        })
        .nullable(),
    /** Where the admitted member's agent answers, so a laptop can reach the mesh. */
    address: z.string().max(2048).nullable(),
})

export type MeshDescribeAdmissionOutput = z.infer<
    typeof meshDescribeAdmissionOutput
>

const meshDescribeAdmissionOps = standard.zod(
    meshDescribeAdmissionOutput,
    'meshDescribeAdmission'
)

/**
 * Answers what a token would admit, without consuming it and without revealing the swarm credential. The public API
 * serves this to a laptop that has not joined yet; the token is the only key.
 */
export const nodeAgentMeshDescribeAdmissionContract = meshDescribeAdmissionOps
    .create()
    .path('/admissions/describe')
    .input((b) => b.body(meshDescribeAdmissionInput))
    .output(meshDescribeAdmissionOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
