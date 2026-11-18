import z from 'zod/v4'

import {
    listMetaSchema,
    listQueryTextSchema,
} from '@deployer/contracts-common/list-query.schema'
import { dockerImageEntitySchema } from '@deployer/contracts-entities'
import {
    createFilterConfig,
    standard,
    type ComputeInputSchema,
    standardDomainErrorContracts,
} from '@deployer/orpc-utils'

const dockerImageListItemSchema = dockerImageEntitySchema
    .omit({ relations: true })
    .extend({
        projectId: z.string().optional(),
    })
const dockerImageOps = standard.zod(dockerImageListItemSchema, 'dockerImage')

const dockerImageListBuilder = createFilterConfig(dockerImageOps)
    .withPagination({
        defaultLimit: 50,
        maxLimit: 100,
        includeOffset: true,
    } as const)
    .withSorting(
        ['createdAt', 'lastSeenAt', 'registry', 'repository'] as const,
        {
            defaultField: 'lastSeenAt',
            defaultDirection: 'desc',
        }
    )
    .withFiltering({
        registry: {
            schema: dockerImageListItemSchema.shape.registry,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        repository: {
            schema: dockerImageListItemSchema.shape.repository,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        tag: {
            schema: dockerImageListItemSchema.shape.tag,
            operators: ['eq', 'like', 'ilike'] as const,
        },
        projectId: { schema: z.string(), operators: ['eq'] as const },
    })

export const dockerImageListConfigSchemas = dockerImageListBuilder.buildConfig()

/** `q` matches `registry/repository:tag` — the string an operator pastes. */
export const dockerImageListInputSchema = z.intersection(
    dockerImageListBuilder.buildInputSchema(),
    z.object({ q: listQueryTextSchema })
)

export type DockerImageListInput = ComputeInputSchema<
    typeof dockerImageListConfigSchemas
> & { q?: string }

export const dockerListImagesContract = dockerImageOps
    .list(dockerImageListConfigSchemas)
    .input(
        z.object({
            query: dockerImageListInputSchema.prefault({} as never),
        })
    )
    .output(
        z.object({
            data: z.array(dockerImageListItemSchema),
            meta: listMetaSchema,
        })
    )
    .path('/')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
