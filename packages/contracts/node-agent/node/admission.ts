import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { meshNodeOverlayAdmissionSchema } from './status'

const meshNodeRetryAdmissionOps = standard.zod(
    meshNodeOverlayAdmissionSchema,
    'meshNodeRetryOverlayAdmission'
)

/**
 * Settles this node's overlay address again, from the salt after the one it is on (NET-059).
 *
 * The admission itself is automatic — every overlay pass retries the next salt when a member with a lower id already
 * holds the address — but a pass cannot tell a stale roster from a real collision, and an operator who has fixed the
 * roster wants the node off the address it kept. This is that act: abandon the current salt, settle from the next one,
 * and answer what the admission came to. The interface follows on the next overlay pass.
 *
 * Served only on the node door: a node's address is its own, and this is an operator action (the admin door), not
 * something every service on the node may do.
 */
export const meshNodeRetryAdmissionContract = meshNodeRetryAdmissionOps
    .create()
    .path('/overlay-admission/retry')
    .input((b) => b.body(z.object({})))
    .output(meshNodeOverlayAdmissionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
