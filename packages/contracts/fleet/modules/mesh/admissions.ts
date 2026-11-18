import z from 'zod/v4'

import { standard, meshDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Operator members and time-boxed admissions (C3, NET-075), as the fleet exposes them.
 *
 * The agent owns the admission record and the clock that expires it; these procedures are the operator's way to issue a
 * 4-hour guest, read who is admitted, revoke one, and answer a laptop's "what would this token give me?" before it joins.
 */

const admissionScopeSchema = z
    .array(
        z
            .string()
            .max(128)
            .regex(
                /^(mesh|console|lane:[a-z0-9][a-z0-9._-]*|service:[a-z0-9][a-z0-9._-]*|port:[1-9][0-9]{0,4})$/
            )
    )
    .max(32)
    .default([])

export const fleetAdmissionSchema = z.object({
    nodeId: z.string().min(1).max(256),
    kind: z.enum(['node', 'operator']),
    scope: admissionScopeSchema,
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative().nullable(),
    issuer: z.string().max(256),
})

export const fleetAdmissionEventSchema = z.object({
    at: z.number().int().nonnegative(),
    action: z.enum(['issue', 'redeem', 'expire', 'revoke']),
    subject: z.string().max(512),
    actor: z.string().max(256),
})

export const meshIssueAdmissionInput = z.object({
    /**
     * How long the guest is a member. Bounded at 24 h: a longer grant is not a guest, and expiry is the whole point.
     * Defaults to four hours, the contractor window this feature exists for.
     */
    ttlMs: z
        .number()
        .int()
        .positive()
        .max(24 * 60 * 60 * 1000)
        .default(4 * 60 * 60 * 1000),
    /** The node the token is bound to, when the operator already knows it. */
    nodeId: z.string().min(1).max(128).optional(),
    /** What the guest may reach. Empty means the issuer's default (`mesh`, `lane:private`, `console`). */
    scope: admissionScopeSchema,
})
export type MeshIssueAdmissionInput = z.infer<typeof meshIssueAdmissionInput>

export const meshIssueAdmissionOutput = z.object({
    /** Hand this to the laptop. Shown once. */
    token: z.string(),
    expiresAt: z.number(),
})
export type MeshIssueAdmissionOutput = z.infer<typeof meshIssueAdmissionOutput>

export const meshAdmissionsListOutput = z.object({
    admissions: z.array(fleetAdmissionSchema),
    events: z.array(fleetAdmissionEventSchema),
})
export type MeshAdmissionsListOutput = z.infer<typeof meshAdmissionsListOutput>

export const meshRevokeAdmissionInput = z.object({
    nodeId: z.string().min(1).max(256),
})
export type MeshRevokeAdmissionInput = z.infer<typeof meshRevokeAdmissionInput>

export const meshRevokeAdmissionOutput = z.object({
    blocked: z.array(z.string()),
})
export type MeshRevokeAdmissionOutput = z.infer<
    typeof meshRevokeAdmissionOutput
>

export const meshDescribeAdmissionInput = z.object({
    token: z.string().min(1).max(4096),
})
export type MeshDescribeAdmissionInput = z.infer<
    typeof meshDescribeAdmissionInput
>

export const meshDescribeAdmissionOutput = z.object({
    admission: z
        .object({
            kind: z.enum(['node', 'operator']),
            scope: admissionScopeSchema,
            expiresAt: z.number().int().nonnegative(),
            issuer: z.string().max(256),
        })
        .nullable(),
    address: z.string().max(2048).nullable(),
})
export type MeshDescribeAdmissionOutput = z.infer<
    typeof meshDescribeAdmissionOutput
>

const issueOps = standard.zod(meshIssueAdmissionOutput, 'meshIssueAdmission')
const listOps = standard.zod(meshAdmissionsListOutput, 'meshAdmissions')
const revokeOps = standard.zod(
    meshRevokeAdmissionOutput,
    'meshRevokeAdmission'
)
const describeOps = standard.zod(
    meshDescribeAdmissionOutput,
    'meshDescribeAdmission'
)

/** Issues an operator admission. The token is the guest's only key; it is spent the first time it is redeemed. */
export const meshIssueAdmissionContract = issueOps
    .create()
    .path('/admissions/issue')
    .input((b) => b.body(meshIssueAdmissionInput))
    .output(meshIssueAdmissionOutput)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/** Every admission this node's agent knows of, with the admissions audit trail. */
export const meshListAdmissionsContract = listOps
    .list()
    .path('/admissions')
    .input(z.object({}))
    .output(meshAdmissionsListOutput)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/** Ends an admission now: the member is blocked and forgotten on every node that honours the replicated block. */
export const meshRevokeAdmissionContract = revokeOps
    .create()
    .path('/admissions/revoke')
    .input((b) => b.body(meshRevokeAdmissionInput))
    .output(meshRevokeAdmissionOutput)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/**
 * What a token would admit, without consuming it and without revealing the swarm credential. Public on purpose: a
 * laptop that has not joined yet has no session, and the token is the only key it holds.
 */
export const meshDescribeAdmissionContract = describeOps
    .create()
    .path('/admissions/describe')
    .input((b) => b.body(meshDescribeAdmissionInput))
    .output(meshDescribeAdmissionOutput)
    .errors((e) => meshDomainErrorContracts(e))
    .build()
