import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { route } from '@deployer/orpc-utils/builder'

/**
 * The project peer procedure runtime calls to merge service metadata,
 * declared locally.
 *
 * ── WHY IT IS DECLARED HERE ──────────────────────────────────────────────────
 * Runtime imports only its own contract package; it does not depend on
 * `@deployer/project-contracts` (adding that dependency is an integration
 * decision). This file carries the exact wire shape of the owning contract
 * `packages/contracts/project/modules/service/internal.ts`
 * (`projectInternalContract.mergeServiceMetadata`).
 *
 * The path, method and body/output schemas must stay byte-for-byte equal to the
 * owning contract. When the shared contract is wired in, delete this file and
 * import the owner instead.
 */

export const projectServiceMetadataMergeInputSchema = z.object({
    serviceId: z.uuid(),
    patch: z.record(z.string(), z.unknown()),
})

export const projectServiceMetadataContract = oc.router({
    mergeServiceMetadata: route({
        method: 'POST',
        path: '/internal/project/services/metadata/merge',
    })
        .input((b) => b.body(projectServiceMetadataMergeInputSchema))
        .output(
            z.object({
                updated: z.boolean(),
            })
        )
        .build(),
})

export type ProjectServiceMetadataContract =
    typeof projectServiceMetadataContract
