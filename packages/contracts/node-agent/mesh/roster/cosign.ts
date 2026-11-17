import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * A peer's agreement to a catastrophic roster operation (IDEA-004).
 *
 * The caller does not send a list of cosignatures it collected: it asks each member's agent in turn, and every agent
 * answers from its OWN copy of the roster authority. A cosign is therefore one member saying "with what I know, I agree
 * that `requestedBy` may `action` on `subject`". It travels on the credentialed mesh link, so it is authenticated at the
 * transport; per-member signatures are NET-076/IDEA-014 and will replace this assertion without changing the shape.
 */
export const meshCosignActionSchema = z.enum(['revoke'])

export const meshCosignInput = z.object({
    action: meshCosignActionSchema,
    /** The member the operation would apply to. */
    subject: z.string().min(1).max(256),
    /** The member asking; the answering agent checks that member's capability, not the caller's claim alone. */
    requestedBy: z.string().min(1).max(256),
})

export const meshCosignOutput = z.object({
    /** Whether this member agrees. */
    approve: z.boolean(),
    /** The answering member: the caller counts distinct node ids, so a peer cannot answer twice. */
    nodeId: z.string().min(1),
    /** Why it refused, for the caller's log. Null when it agreed. */
    reason: z.string().max(512).nullable(),
})

export type MeshCosignInput = z.infer<typeof meshCosignInput>
export type MeshCosignOutput = z.infer<typeof meshCosignOutput>

const meshCosignOps = standard.zod(meshCosignOutput, 'meshCosign')

/**
 * Asks one member whether it agrees to a catastrophic operation. Served on the peer door: it is the member's own
 * authority that answers, so a compromised caller can collect refusals but cannot mint approvals.
 */
export const meshCosignContract = meshCosignOps
    .create()
    .path('/cosign')
    .input((b) => b.body(meshCosignInput))
    .output(meshCosignOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
