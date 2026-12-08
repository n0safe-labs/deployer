import * as z from 'zod'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { serviceDependencyTargetConfigSchema } from './shared'

/** PROJ-164: edit an existing edge's requiredness / target policy. */
export const serviceDependencyUpdateBodySchema = z
    .object({
        isRequired: z.boolean().optional(),
        targetConfig: serviceDependencyTargetConfigSchema.optional(),
    })
    .refine(
        (body) =>
            body.isRequired !== undefined || body.targetConfig !== undefined,
        { message: 'Provide isRequired and/or targetConfig' }
    )

export const serviceDependencyUpdateOutputSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    dependsOnServiceId: z.uuid(),
    isRequired: z.boolean(),
    targetConfig: serviceDependencyTargetConfigSchema,
    createdAt: z.string(),
})

const serviceDependencyUpdateOps = standard.zod(
    serviceDependencyUpdateOutputSchema,
    'serviceDependencyUpdate'
)

export const serviceUpdateDependencyContract = serviceDependencyUpdateOps
    .patch({ idFieldName: 'dependencyId', idSchema: z.uuid() })
    .summary('Update service dependency policy')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/dependencies/${p('dependencyId', z.uuid())}`
            )
            .body(serviceDependencyUpdateBodySchema)
    )
    .output(serviceDependencyUpdateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
