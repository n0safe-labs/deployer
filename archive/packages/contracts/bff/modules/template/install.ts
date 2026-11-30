import z from 'zod/v4'

import {
    templateInstallInputSchema,
    templateInstallationSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const templateInstallOps = standard.zod(
    templateInstallationSchema,
    'templateInstallation'
)

/**
 * POST /templates/install — create the REAL project/environment/service rows a
 * template describes (FEAT-001), optionally triggering the existing runner.
 * Access is checked on the target project when one is named, and on the created
 * project otherwise.
 */
export const templateInstallContract = templateInstallOps
    .create()
    .path('/install')
    .input((b) => b.body(templateInstallInputSchema))
    .output(templateInstallationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /templates/installations — install history for a project or template. */
export const templateListInstallationsContract = templateInstallOps
    .list()
    .path('/installations')
    .input((b) =>
        b.query(
            z.object({
                projectId: z.uuid().optional(),
                templateId: z.uuid().optional(),
            })
        )
    )
    .output(z.object({ data: z.array(templateInstallationSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
