import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { projectResourceConfigSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    PROJECT_TRANSFER_LIMITS,
    PROJECT_TRANSFER_SCHEMA_VERSION,
    PROJECT_TRANSFER_SECRET_PLACEHOLDER,
    projectTransferCloneInputSchema,
    projectTransferConflictPolicySchema,
    projectTransferExportBundleSchema,
    projectTransferExportQuerySchema,
    projectTransferFormatSchema,
    projectTransferImportInputSchema,
    projectTransferMoveGroupInputSchema,
    projectTransferMoveServiceInputSchema,
    projectTransferReportSchema,
} from '@deployer/project-contracts/modules/project-transfer/index'

import {
    projectAckSchema,
    projectCreateInputSchema,
    projectCreatedSchema,
    projectDetailViewSchema,
    projectDomainAddInputSchema,
    projectDomainAddedSchema,
    projectDomainVerifiedSchema,
    projectListQuerySchema,
    projectListViewSchema,
} from './service-schemas'

/**
 * FEAT-089 — export/import, clone and move, as the dashboard calls them.
 *
 * The document and report shapes are the owner's (`@deployer/project-contracts`):
 * the screen must render exactly what the project service will write, and a
 * second copy of the schema would let the two drift. The BFF adds only its
 * public paths and the delegated access statement.
 */
export {
    PROJECT_TRANSFER_LIMITS,
    PROJECT_TRANSFER_SCHEMA_VERSION,
    PROJECT_TRANSFER_SECRET_PLACEHOLDER,
    projectTransferCloneInputSchema,
    projectTransferConflictPolicySchema,
    projectTransferExportBundleSchema,
    projectTransferExportQuerySchema,
    projectTransferFormatSchema,
    projectTransferImportInputSchema,
    projectTransferMoveGroupInputSchema,
    projectTransferMoveServiceInputSchema,
    projectTransferReportSchema,
}
export type {
    ProjectTransferCloneInput,
    ProjectTransferConflictPolicy,
    ProjectTransferDocument,
    ProjectTransferDomain,
    ProjectTransferEnvironment,
    ProjectTransferExportBundle,
    ProjectTransferFormat,
    ProjectTransferGroup,
    ProjectTransferImportInput,
    ProjectTransferMoveGroupInput,
    ProjectTransferMoveServiceInput,
    ProjectTransferReport,
    ProjectTransferReportEntry,
    ProjectTransferRequiredSecret,
    ProjectTransferSchedule,
    ProjectTransferService,
    ProjectTransferServiceRuntime,
    ProjectTransferVariableSet,
} from '@deployer/project-contracts/modules/project-transfer/index'

/**
 * Projects: the one thing the dashboard needs before it can create a real service.
 *
 * The tree group that carries a `projectId` is a real project. Without this route the
 * add-service form can only create browser drafts. The owning project service still
 * decides who may create one; the BFF forwards the caller's credentials.
 */
const projectOps = standard.zod(projectCreatedSchema, 'project')

export const bffProjectCreateContract = projectOps
    .create()
    .path('/projects')
    .input((b) => b.body(projectCreateInputSchema))
    .output(projectCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const projectListOps = standard.zod(projectListViewSchema, 'projectList')
const projectDetailOps = standard.zod(projectDetailViewSchema, 'projectDetail')

/**
 * Projects, paginated — the list the CLI's `projects list` and the dashboard's
 * Projects section read.
 *
 * The project service already owns the filter language and the caller's access
 * scope (`memberId` is intersected with the caller's membership, never widened),
 * so this procedure forwards the translated query and reshapes nothing but the
 * page envelope.
 */
export const bffProjectListContract = projectListOps
    .list()
    .path('/projects')
    .input((b) => b.query(projectListQuerySchema))
    .output(projectListViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One project with its services, environments, domains and the sections that could not be read. */
export const projectGetContract = projectDetailOps
    .read({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) => b.params((p) => p`/projects/${p('projectId', z.string())}`))
    .output(projectDetailViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const domainAddedOps = standard.zod(
    projectDomainAddedSchema,
    'projectDomainAdded'
)
const domainVerifiedOps = standard.zod(
    projectDomainVerifiedSchema,
    'projectDomainVerified'
)
const ackOps = standard.zod(projectAckSchema, 'projectAck')

export const projectAddDomainContract = domainAddedOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/projects/${p('projectId', z.string())}/domains`)
            .body(projectDomainAddInputSchema)
    )
    .output(projectDomainAddedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectVerifyDomainContract = domainVerifiedOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.string())}/domains/${p('domainId', z.string())}/verify`
            )
            .body(z.object({}))
    )
    .output(projectDomainVerifiedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectRemoveDomainContract = ackOps
    .delete({ idFieldName: 'domainId', idSchema: z.string() })
    .input((b) =>
        b.params(
            (p) =>
                p`/projects/${p('projectId', z.string())}/domains/${p('domainId', z.string())}`
        )
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const resourceConfigOps = standard.zod(
    projectResourceConfigSchema,
    'projectResourceConfig'
)

export const projectResourceConfigUpdateInputSchema = z
    .object(projectResourceConfigSchema.shape)
    .partial()

/**
 * The per-project service quota and the resource defaults a new service starts with.
 *
 * The project service owns the values and the rule; the BFF exposes them on the project
 * screen and forwards the caller's credentials. Saving `maxServicesPerProject` here is
 * what lifts a project out of "20 of 20" without a deploy.
 */
export const projectResourceConfigReadContract = resourceConfigOps
    .read({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) =>
        b.params(
            (p) => p`/projects/${p('projectId', z.string())}/config/resource`
        )
    )
    .output(projectResourceConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectResourceConfigUpdateContract = resourceConfigOps
    .patch({ idFieldName: 'projectId', idSchema: z.string() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.string())}/config/resource`
            )
            .body(projectResourceConfigUpdateInputSchema)
    )
    .output(projectResourceConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const resourceConfigContract = oc.router({
    read: projectResourceConfigReadContract,
    update: projectResourceConfigUpdateContract,
})

const exportOps = standard.zod(
    projectTransferExportBundleSchema,
    'projectTransferExport'
)
const reportOps = standard.zod(
    projectTransferReportSchema,
    'projectTransferReport'
)

/**
 * Download one project's portable document. `format=json|yaml` chooses the
 * serialization; the answer carries the content and its checksum so the browser
 * can save the file without a second request.
 */
export const bffProjectTransferExportContract = exportOps
    .read({ idFieldName: 'projectId', idSchema: z.uuid() })
    .path('/projects/{projectId}/transfer/export')
    .input((b) =>
        b
            .params(
                (p) => p`/projects/${p('projectId', z.uuid())}/transfer/export`
            )
            .query(projectTransferExportQuerySchema)
    )
    .output(projectTransferExportBundleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Validate an upload and report what an import WOULD do. No rows are written. */
export const bffProjectTransferPreviewImportContract = reportOps
    .create()
    .path('/projects/transfer/import/preview')
    .input((b) => b.body(projectTransferImportInputSchema))
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Import into an existing project, or create one when no target is named. */
export const bffProjectTransferImportContract = reportOps
    .create()
    .path('/projects/transfer/import')
    .input((b) => b.body(projectTransferImportInputSchema))
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Clone one project through the same export/import pipeline. */
export const bffProjectTransferCloneContract = reportOps
    .create()
    .path('/projects/{projectId}/transfer/clone')
    .input((b) =>
        b
            .params(
                (p) => p`/projects/${p('projectId', z.uuid())}/transfer/clone`
            )
            .body(projectTransferCloneInputSchema)
    )
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Move one service (and its subtree) to another project. */
export const bffProjectTransferMoveServiceContract = reportOps
    .create()
    .path('/projects/transfer/services/{serviceId}/move')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/transfer/services/${p('serviceId', z.uuid())}/move`
            )
            .body(projectTransferMoveServiceInputSchema)
    )
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Move one group (and its subtree) to another project. */
export const bffProjectTransferMoveGroupContract = reportOps
    .create()
    .path('/projects/transfer/groups/{groupId}/move')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/transfer/groups/${p('groupId', z.uuid())}/move`
            )
            .body(projectTransferMoveGroupInputSchema)
    )
    .output(projectTransferReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffProjectTransferContract = oc.router({
    export: bffProjectTransferExportContract,
    previewImport: bffProjectTransferPreviewImportContract,
    import: bffProjectTransferImportContract,
    clone: bffProjectTransferCloneContract,
    moveService: bffProjectTransferMoveServiceContract,
    moveGroup: bffProjectTransferMoveGroupContract,
})

export const projectsContract = oc.router({
    list: bffProjectListContract,
    get: projectGetContract,
    create: bffProjectCreateContract,
    addDomain: projectAddDomainContract,
    verifyDomain: projectVerifyDomainContract,
    removeDomain: projectRemoveDomainContract,
    resourceConfig: resourceConfigContract,
    transfer: bffProjectTransferContract,
})

export type ProjectsContract = typeof projectsContract
