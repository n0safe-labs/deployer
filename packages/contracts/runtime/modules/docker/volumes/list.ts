import z from 'zod/v4'

import {
    listMetaSchema,
    listQueryTextSchema,
} from '@deployer/contracts-common/list-query.schema'
import { dockerVolumeEntitySchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const dockerVolumeListItemSchema = dockerVolumeEntitySchema.omit({
    relations: true,
})
const dockerVolumeOps = standard.zod(dockerVolumeListItemSchema, 'dockerVolume')

const dockerVolumeListBuilder = createFilterConfig(dockerVolumeOps)
    .withPagination({
        defaultLimit: 50,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(['createdAt', 'updatedAt', 'name'] as const, {
        defaultField: 'updatedAt',
        defaultDirection: 'desc',
    })
    .withFiltering({
        name: {
            schema: dockerVolumeListItemSchema.shape.name,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        driver: {
            schema: dockerVolumeListItemSchema.shape.driver,
            operators: ['eq'] as const,
        },
    })

export const dockerVolumeListConfigSchemas =
    dockerVolumeListBuilder.buildConfig()

/** `q` matches the volume name. */
export const dockerVolumeListInputSchema = z.intersection(
    dockerVolumeListBuilder.buildInputSchema(),
    z.object({ q: listQueryTextSchema })
)

export type DockerVolumeListInput = ComputeInputSchema<
    typeof dockerVolumeListConfigSchemas
> & { q?: string }

export const dockerListVolumesContract = dockerVolumeOps
    .list(dockerVolumeListConfigSchemas)
    .input(
        z.object({
            query: dockerVolumeListInputSchema.prefault({} as never),
        })
    )
    .output(
        z.object({
            data: z.array(dockerVolumeListItemSchema),
            meta: listMetaSchema,
        })
    )
    .path('/')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
