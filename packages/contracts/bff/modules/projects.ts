import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    collaboratorSchema,
    projectAssignableRoleSchema,
    projectResourceConfigSchema,
    projectSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { projectArchiveOutputSchema } from '@deployer/project-contracts/modules/project/archive'
import {
    projectInvitationAcceptResultSchema,
    projectInvitationIssuedSchema,
    projectInvitationPreviewSchema,
    projectInvitationSchema,
    projectTransferOfferSchema,
    projectTransferPreviewSchema,
    projectTransferResultSchema,
} from '@deployer/project-contracts/modules/project/collaborators/index'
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
    type ProjectListQuery,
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
 * E02 project lifecycle — copy-link invitations, ownership transfer as an
 * offer, and archive/restore. The wire shapes are the project service's
 * (`@deployer/project-contracts/modules/project/collaborators`, plus the
 * archive output): the dashboard renders exactly what the owner minted,
 * so the BFF re-exports them instead of keeping a second copy that drifts.
 */
export {
    collaboratorSchema,
    projectArchiveOutputSchema,
    projectInvitationAcceptResultSchema,
    projectInvitationIssuedSchema,
    projectInvitationPreviewSchema,
    projectInvitationSchema,
    projectSchema,
    projectTransferOfferSchema,
    projectTransferPreviewSchema,
    projectTransferResultSchema,
}
export type {
    ProjectInvitation,
    ProjectInvitationAcceptResult,
    ProjectInvitationIssued,
    ProjectInvitationPreview,
    ProjectTransferOffer,
    ProjectTransferPreview,
    ProjectTransferResult,
} from '@deployer/project-contracts/modules/project/collaborators/index'
export type { ProjectArchiveOutput } from '@deployer/project-contracts/modules/project/archive'

/** Minting an invitation: the invitee's email and the role it grants. */
export const projectInvitationCreateInputSchema = z.object({
    email: z.email(),
    role: projectAssignableRoleSchema,
})
export type ProjectInvitationCreateInput = z.output<
    typeof projectInvitationCreateInputSchema
>

/** Proposing an ownership transfer to an existing member, with an optional note. */
export const projectOwnershipOfferInputSchema = z.object({
    userId: z.string().min(1),
    note: z.string().max(500).optional(),
})
export type ProjectOwnershipOfferInput = z.output<
    typeof projectOwnershipOfferInputSchema
>

/**
 * The list query plus the explicit archived opt-in. Default `false`, so a
 * bare list never shows archived projects; the BFF forwards it as
 * `filter.archived = { operator: 'eq', value }` to the project service.
 */
export const bffProjectListQuerySchema = projectListQuerySchema.extend({
    archived: z.boolean().default(false),
})
export type BffProjectListQuery = ProjectListQuery & {
    archived?: boolean
}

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
    .input((b) => b.query(bffProjectListQuerySchema))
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

// ── E02 lifecycle: members, invitations, ownership, archive/restore ──────────
// Paths are absolute (`/projects/...`) like the contracts above; the project
// service's own routes are the same shapes below its `/projects` prefix (its
// params are named `id` there, `projectId` here). Every procedure forwards to
// the project service, which decides access — see the controller.

const memberOps = standard.zod(collaboratorSchema, 'projectMember')
const invitationOps = standard.zod(projectInvitationSchema, 'projectInvitation')
const invitationIssuedOps = standard.zod(
    projectInvitationIssuedSchema,
    'projectInvitationIssued'
)
const invitationPreviewOps = standard.zod(
    projectInvitationPreviewSchema,
    'projectInvitationPreview'
)
const invitationAcceptOps = standard.zod(
    projectInvitationAcceptResultSchema,
    'projectInvitationAcceptResult'
)
const transferPreviewOps = standard.zod(
    projectTransferPreviewSchema,
    'projectTransferPreview'
)
const transferOfferOps = standard.zod(
    projectTransferOfferSchema,
    'projectTransferOffer'
)
const transferResultOps = standard.zod(
    projectTransferResultSchema,
    'projectTransferResult'
)
const archiveOps = standard.zod(projectArchiveOutputSchema, 'projectArchive')
const restoredProjectOps = standard.zod(projectSchema, 'projectRestored')

const successMessageSchema = z.object({
    success: z.literal(true),
    message: z.string(),
})

/** `GET /projects/{projectId}/members` — the project's collaborator rows. */
export const bffProjectMembersListContract = memberOps
    .list()
    .path('/projects/{projectId}/members')
    .input((b) =>
        b.params((p) => p`/projects/${p('projectId', z.uuid())}/members`)
    )
    .output(z.object({ members: z.array(collaboratorSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const membersContract = oc.router({
    list: bffProjectMembersListContract,
})

/** `POST /projects/{projectId}/invitations` — mint a copy-link invitation. */
export const bffProjectInvitationsCreateContract = invitationIssuedOps
    .create()
    .path('/projects/{projectId}/invitations')
    .input((b) =>
        b
            .params((p) => p`/projects/${p('projectId', z.uuid())}/invitations`)
            .body(projectInvitationCreateInputSchema)
    )
    .output(projectInvitationIssuedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `GET /projects/{projectId}/invitations` — pending invitations (never a token). */
export const bffProjectInvitationsListContract = invitationOps
    .list()
    .path('/projects/{projectId}/invitations')
    .input((b) =>
        b.params((p) => p`/projects/${p('projectId', z.uuid())}/invitations`)
    )
    .output(z.object({ invitations: z.array(projectInvitationSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `DELETE /projects/{projectId}/invitations/{invitationId}` — revoke one. */
export const bffProjectInvitationsRevokeContract = invitationOps
    .delete({ idFieldName: 'invitationId', idSchema: z.uuid() })
    .path('/projects/{projectId}/invitations/{invitationId}')
    .input((b) =>
        b.params(
            (p) =>
                p`/projects/${p('projectId', z.uuid())}/invitations/${p('invitationId', z.uuid())}`
        )
    )
    .output(successMessageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * `GET /projects/invitations/{token}` — what the link points at. Callable
 * without a session: the token is the credential (controller: accessPublic).
 */
export const bffProjectInvitationsPreviewContract = invitationPreviewOps
    .read({ idFieldName: 'token', idSchema: z.string().min(20) })
    .path('/projects/invitations/{token}')
    .input((b) =>
        b.params(
            (p) => p`/projects/invitations/${p('token', z.string().min(20))}`
        )
    )
    .output(projectInvitationPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `POST /projects/invitations/{token}/accept` — a signed-in holder joins. */
export const bffProjectInvitationsAcceptContract = invitationAcceptOps
    .create()
    .path('/projects/invitations/{token}/accept')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/invitations/${p('token', z.string().min(20))}/accept`
            )
            .body(z.object({}))
    )
    .output(projectInvitationAcceptResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const invitationsContract = oc.router({
    create: bffProjectInvitationsCreateContract,
    list: bffProjectInvitationsListContract,
    revoke: bffProjectInvitationsRevokeContract,
    preview: bffProjectInvitationsPreviewContract,
    accept: bffProjectInvitationsAcceptContract,
})

/** `GET /projects/{projectId}/transfer/preview?userId=…` — what a transfer would do. */
export const bffProjectOwnershipPreviewContract = transferPreviewOps
    .read({ idFieldName: 'projectId', idSchema: z.uuid() })
    .path('/projects/{projectId}/transfer/preview')
    .input((b) =>
        b
            .params(
                (p) => p`/projects/${p('projectId', z.uuid())}/transfer/preview`
            )
            .query(z.object({ userId: z.string().min(1) }))
    )
    .output(projectTransferPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `POST /projects/{projectId}/transfer` — propose an ownership transfer. */
export const bffProjectOwnershipOfferContract = transferOfferOps
    .create()
    .path('/projects/{projectId}/transfer')
    .input((b) =>
        b
            .params((p) => p`/projects/${p('projectId', z.uuid())}/transfer`)
            .body(projectOwnershipOfferInputSchema)
    )
    .output(projectTransferOfferSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `GET /projects/{projectId}/transfer` — the pending offer, if any. */
export const bffProjectOwnershipGetContract = transferOfferOps
    .read({ idFieldName: 'projectId', idSchema: z.uuid() })
    .path('/projects/{projectId}/transfer')
    .input((b) =>
        b.params((p) => p`/projects/${p('projectId', z.uuid())}/transfer`)
    )
    .output(z.object({ offer: projectTransferOfferSchema.nullable() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `POST /projects/transfers/{transferId}/accept` — the target accepts. */
export const bffProjectOwnershipAcceptContract = transferResultOps
    .create()
    .path('/projects/transfers/{transferId}/accept')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/transfers/${p('transferId', z.uuid())}/accept`
            )
            .body(z.object({}))
    )
    .output(projectTransferResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `POST /projects/transfers/{transferId}/decline` — the target declines. */
export const bffProjectOwnershipDeclineContract = transferOfferOps
    .create()
    .path('/projects/transfers/{transferId}/decline')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/transfers/${p('transferId', z.uuid())}/decline`
            )
            .body(z.object({}))
    )
    .output(successMessageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `DELETE /projects/{projectId}/transfer` — the owner cancels the offer. */
export const bffProjectOwnershipCancelContract = transferOfferOps
    .delete({ idFieldName: 'projectId', idSchema: z.uuid() })
    .path('/projects/{projectId}/transfer')
    .input((b) =>
        b.params((p) => p`/projects/${p('projectId', z.uuid())}/transfer`)
    )
    .output(successMessageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const ownershipContract = oc.router({
    preview: bffProjectOwnershipPreviewContract,
    offer: bffProjectOwnershipOfferContract,
    get: bffProjectOwnershipGetContract,
    accept: bffProjectOwnershipAcceptContract,
    decline: bffProjectOwnershipDeclineContract,
    cancel: bffProjectOwnershipCancelContract,
})

/** `POST /projects/{projectId}/archive` — archive (reports what stopped). */
export const bffProjectArchiveContract = archiveOps
    .create()
    .path('/projects/{projectId}/archive')
    .input((b) =>
        b
            .params((p) => p`/projects/${p('projectId', z.uuid())}/archive`)
            .body(z.object({}))
    )
    .output(projectArchiveOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** `POST /projects/{projectId}/restore` — bring an archived project back. */
export const bffProjectRestoreContract = restoredProjectOps
    .create()
    .path('/projects/{projectId}/restore')
    .input((b) =>
        b
            .params((p) => p`/projects/${p('projectId', z.uuid())}/restore`)
            .body(z.object({}))
    )
    .output(projectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const projectsContract = oc.router({
    list: bffProjectListContract,
    get: projectGetContract,
    create: bffProjectCreateContract,
    addDomain: projectAddDomainContract,
    verifyDomain: projectVerifyDomainContract,
    removeDomain: projectRemoveDomainContract,
    resourceConfig: resourceConfigContract,
    transfer: bffProjectTransferContract,
    members: membersContract,
    invitations: invitationsContract,
    ownership: ownershipContract,
    archive: bffProjectArchiveContract,
    restore: bffProjectRestoreContract,
})

export type ProjectsContract = typeof projectsContract
