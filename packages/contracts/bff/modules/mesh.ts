import { oc } from '@orpc/contract'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    meshDescribeAdmissionInput,
    meshDescribeAdmissionOutput,
} from '@deployer/fleet-contracts'

import { bffMeshViewContract } from './mesh-view'

export * from './mesh-view'

/**
 * Mesh onboarding — the one public procedure a laptop needs BEFORE it has a
 * session on the remote platform.
 *
 * `deployer mesh connect <token>` asks "what would this token admit?" without
 * consuming it and without revealing the swarm credential. The fleet service
 * owns the admission record and is the only authority on the answer; the BFF
 * exposes the same procedure publicly because a caller that has not joined yet
 * has no session to present.
 *
 * This is deliberately NOT an authenticated alias of the fleet's route: the
 * token is the only key, and a down BFF is an exit-5 answer rather than a reason
 * to fall back to an untyped fetch.
 */
const meshDescribeOps = standard.zod(
    meshDescribeAdmissionOutput,
    'meshDescribeAdmission'
)

export const meshDescribeContract = meshDescribeOps
    .create()
    .path('/mesh/describe')
    .input((b) => b.body(meshDescribeAdmissionInput))
    .output(meshDescribeAdmissionOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffMeshContract = oc.router({
    describe: meshDescribeContract,
    ...bffMeshViewContract,
})

export type MeshContract = typeof bffMeshContract
