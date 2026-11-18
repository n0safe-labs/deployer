import * as z from 'zod'

import { serviceVolumeTypeSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * PROJ-100 confirmation + PROJ-044 volume lifecycle, project-side only.
 *
 * What project rows can answer today: the subtree, the dependency edges that
 * point at this service (a required dependent blocks deletion), and the volumes
 * the saved runner config mounts. Runtime-owned counts (containers, routes,
 * DNS records, previews) belong to the deploy-side teardown consumer
 * (DEPLOY-079) and are deliberately absent here rather than guessed.
 */
const serviceDeletionVolumeSchema = z.object({
    /** Stable identity: survives redeploys and service renames. */
    name: z.string(),
    mountPath: z.string(),
    /** Bind source path, NFS export or S3 URI, or null for a Docker volume. */
    source: z.string().nullable(),
    /**
     * `volume` is the only type teardown may delete; host- and provider-owned
     * storage (`bind`/`nfs`/`s3`) is always kept.
     */
    type: serviceVolumeTypeSchema,
    readOnly: z.boolean(),
    /** DEPLOY-125: previews mount this volume instead of a per-preview copy. */
    shareWithPreviews: z.boolean(),
    /**
     * What an explicit teardown (`volumes: 'delete'`) removes: Docker volumes
     * only. Host- and provider-owned storage is always kept.
     */
    deletable: z.boolean(),
})

const serviceDeletionImpactOutputSchema = z.object({
    serviceId: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    /**
     * The whole descendant subtree deleted with this one, flattened. A parent
     * deletion cascades, so listing only direct children under-reports it.
     */
    children: z.array(z.object({ id: z.uuid(), name: z.string() })),
    /** Services whose graph references this one. */
    dependents: z.array(
        z.object({
            serviceId: z.uuid(),
            name: z.string(),
            isRequired: z.boolean(),
        })
    ),
    /** Required dependents: deletion is refused until those edges are removed. */
    requiredDependents: z.array(z.uuid()),
    /** Volumes mounted by the saved config, with their stable names. */
    volumes: z.array(serviceDeletionVolumeSchema),
})

export type ServiceDeletionImpact = z.infer<
    typeof serviceDeletionImpactOutputSchema
>

const serviceDeletionImpactOps = standard.zod(
    serviceDeletionImpactOutputSchema,
    'serviceDeletionImpact'
)

export const serviceDeletionImpactContract = serviceDeletionImpactOps
    .read()
    .summary('Preview what deleting a service destroys (confirmation)')
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/deletion-impact`))
    .output(serviceDeletionImpactOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export { serviceDeletionVolumeSchema }
