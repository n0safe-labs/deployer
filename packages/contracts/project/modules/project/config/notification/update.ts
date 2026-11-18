import z from 'zod/v4'

import { projectNotificationConfigSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectNotificationConfigViewSchema } from './view'

const projectNotificationConfigOps = standard.zod(
    projectNotificationConfigSchema,
    'projectNotificationConfig'
)

const projectNotificationConfigUpdateInputSchema = z
    .object(projectNotificationConfigSchema.shape)
    .partial()

export const projectUpdateNotificationConfigContract =
    projectNotificationConfigOps
        .update({ idFieldName: 'id', idSchema: z.uuid() })
        .input((b) =>
            b
                .params((p) => p`/${p('id', z.uuid())}/config/notification`)
                .body(projectNotificationConfigUpdateInputSchema)
        )
        .output(projectNotificationConfigViewSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
