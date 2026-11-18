import {
    createInsertSchema,
    createSelectSchema,
    createUpdateSchema,
} from 'drizzle-zod'

import { deployments } from '@deployer/nest-schema/global/runtime/deployment'

export const deploymentSelectSchema = createSelectSchema(deployments)

export const deploymentInsertSchema = createInsertSchema(deployments)

export const deploymentUpdateSchema = createUpdateSchema(deployments)
