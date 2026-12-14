import z from 'zod/v4'

import {
    environmentKindSchema,
    environmentTriggerSchema,
    environmentRulesSchema,
} from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectEnvironmentOps } from '../shared'

export const projectUpdateEnvironmentContract = projectEnvironmentOps
    .update({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', b.entitySchema.shape.projectId)}/environments/${p('environmentId', b.entitySchema.shape.id)}`
            )
            .body(
                // `.strict()`: an unknown key is a 400 at the boundary, not a
                // silently dropped field the caller believes it configured.
                z
                    .object({
                        name: z.string().min(1).max(100).optional(),
                        kind: environmentKindSchema.optional(),
                        rules: environmentRulesSchema.optional(),
                        trigger: environmentTriggerSchema.nullable().optional(),
                        description: z.string().optional(),
                        /** Pause/resume: false stops new deploys here. */
                        isActive: z.boolean().optional(),
                        /**
                         * The environment's own approval gate, honoured at
                         * deploy time whatever the environment is called.
                         */
                        requireApproval: z.boolean().optional(),
                        domainConfig:
                            b.entitySchema.shape.domainConfig.optional(),
                        deploymentConfig:
                            b.entitySchema.shape.deploymentConfig.optional(),
                        metadata: b.entitySchema.shape.metadata.optional(),
                    })
                    .strict()
            )
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 404 for unknown env; 409 duplicate name; 400 invalid rules/trigger.
        ...standardDomainErrorContracts(e),
    ])
    .build()
