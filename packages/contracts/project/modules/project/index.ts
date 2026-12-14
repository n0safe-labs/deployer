import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { projectArchiveContract } from './archive'
import {
    projectAcceptInvitationContract,
    projectGetCollaboratorsContract,
    projectInvitationPreviewContract,
    projectInviteCollaboratorContract,
    projectListInvitationsContract,
    projectRevokeInvitationContract,
    projectTransferAcceptContract,
    projectTransferCancelContract,
    projectTransferDeclineContract,
    projectTransferOfferGetContract,
    projectTransferOwnershipContract,
    projectTransferPreviewContract,
    projectUpdateCollaboratorContract,
    projectRemoveCollaboratorContract,
} from './collaborators'
import {
    projectGetDeploymentConfigContract,
    projectGetEnvironmentConfigContract,
    projectGetGeneralConfigContract,
    projectGetNotificationConfigContract,
    projectGetResourceConfigContract,
    projectGetSecurityConfigContract,
    projectUpdateDeploymentConfigContract,
    projectUpdateEnvironmentConfigContract,
    projectUpdateGeneralConfigContract,
    projectUpdateNotificationConfigContract,
    projectUpdateResourceConfigContract,
    projectUpdateSecurityConfigContract,
} from './config'
import { projectCreateContract } from './create/create'
import { projectDeleteContract } from './delete'
import {
    projectCreateDeploymentRuleContract,
    projectDeleteDeploymentRuleContract,
    projectListDeploymentRulesContract,
    projectUpdateDeploymentRuleContract,
} from './deployment-rules'
import {
    projectCreateEnvironmentVariableContract,
    projectDeleteEnvironmentVariableContract,
    projectListEnvironmentVariablesContract,
    projectResolveEnvironmentVariablesContract,
    projectResolveServiceEnvironmentVariablesContract,
    projectRotateEnvironmentVariableContract,
    projectRotateEnvironmentVariableScheduledContract,
    projectUpdateEnvironmentVariableContract,
    projectUpdateEnvironmentVariablesContract,
} from './environment-variables'
import {
    projectListEnvironmentsContract,
    projectGetEnvironmentContract,
    projectCreateEnvironmentContract,
    projectUpdateEnvironmentContract,
    projectDeleteEnvironmentContract,
    projectCloneEnvironmentContract,
    projectCloneEnvironmentManifestContract,
    projectClearEnvironmentMatrixOverrideContract,
    projectGetEnvironmentMatrixContract,
    projectGetEnvironmentPauseStateContract,
    projectPauseEnvironmentContract,
    projectResumeEnvironmentContract,
    projectSetEnvironmentMatrixDefaultContract,
    projectSetEnvironmentMatrixOverrideContract,
} from './environments'
import { projectFindByIdContract } from './findById'
import { projectListContract } from './list'
import {
    projectGetNetworkContract,
    projectUpdateNetworkContract,
} from './network'
import { projectSetPlanContract } from './plan'
import { projectRestoreContract } from './restore'
import {
    projectListServiceEnvironmentLinksContract,
    projectUpsertServiceEnvironmentLinkContract,
} from './service-environment-links'
import { projectQueryStreamContract } from './stream'
import {
    projectListVariableTemplatesContract,
    projectGetVariableTemplateContract,
    projectCreateVariableTemplateContract,
    projectUpdateVariableTemplateContract,
    projectDeleteVariableTemplateContract,
} from './templates'
import { projectUpdateContract } from './update'
import {
    projectGetAllEnvironmentStatusesContract,
    projectGetEnvironmentStatusContract,
    projectRefreshEnvironmentStatusContract,
} from './utils'
import {
    projectAttachVariableGroupContract,
    projectCreateVariableGroupContract,
    projectDeleteVariableGroupContract,
    projectDetachVariableGroupContract,
    projectListVariableGroupsContract,
    projectUpdateVariableGroupContract,
} from './variable-groups'

export const projectContract = oc
    .meta(openapi({ tags: ['Project'], prefix: '/projects' }))
    .router({
        // Core CRUD
        list: projectListContract,
        findById: projectFindByIdContract,
        create: projectCreateContract,
        update: projectUpdateContract,
        setPlan: projectSetPlanContract,
        delete: projectDeleteContract,
        // Collaborator management
        getCollaborators: projectGetCollaboratorsContract,
        inviteCollaborator: projectInviteCollaboratorContract,
        updateCollaborator: projectUpdateCollaboratorContract,
        removeCollaborator: projectRemoveCollaboratorContract,
        // Copy-link invitations (E02): invite mints the token (returned
        // once); the rest list/revoke pending rows or redeem a token.
        listInvitations: projectListInvitationsContract,
        revokeInvitation: projectRevokeInvitationContract,
        previewInvitation: projectInvitationPreviewContract,
        acceptInvitation: projectAcceptInvitationContract,
        // Ownership is a project-row fact, so a hand-over is its own
        // operation — as an offer the target accepts, never an instant move.
        transferOwnership: projectTransferOwnershipContract,
        transferPreview: projectTransferPreviewContract,
        getTransferOffer: projectTransferOfferGetContract,
        acceptTransfer: projectTransferAcceptContract,
        declineTransfer: projectTransferDeclineContract,
        cancelTransfer: projectTransferCancelContract,
        // Archive / restore (E02): `metadata.archivedAt`, not a column.
        archiveProject: projectArchiveContract,
        restoreProject: projectRestoreContract,
        // Environment management
        listEnvironments: projectListEnvironmentsContract,
        getEnvironment: projectGetEnvironmentContract,
        createEnvironment: projectCreateEnvironmentContract,
        updateEnvironment: projectUpdateEnvironmentContract,
        deleteEnvironment: projectDeleteEnvironmentContract,
        cloneEnvironment: projectCloneEnvironmentContract,
        cloneManifest: projectCloneEnvironmentManifestContract,
        // Environment pause/resume (E03): is_active authority + pause stamp.
        pauseEnvironment: projectPauseEnvironmentContract,
        resumeEnvironment: projectResumeEnvironmentContract,
        getEnvironmentPauseState: projectGetEnvironmentPauseStateContract,
        // Override matrix (E03): one default + per-environment overrides.
        getEnvironmentMatrix: projectGetEnvironmentMatrixContract,
        setEnvironmentMatrixDefault: projectSetEnvironmentMatrixDefaultContract,
        setEnvironmentMatrixOverride:
            projectSetEnvironmentMatrixOverrideContract,
        clearEnvironmentMatrixOverride:
            projectClearEnvironmentMatrixOverrideContract,
        // Per-environment variables (project default < dependency < environment
        // < service < preview). Secrets stay refs; see EFF-258.
        listEnvironmentVariables: projectListEnvironmentVariablesContract,
        createEnvironmentVariable: projectCreateEnvironmentVariableContract,
        updateEnvironmentVariable: projectUpdateEnvironmentVariableContract,
        rotateEnvironmentVariable: projectRotateEnvironmentVariableContract,
        // The system-actor door: the value is generated server-side and never
        // crosses the wire back to the scheduler.
        rotateEnvironmentVariableScheduled:
            projectRotateEnvironmentVariableScheduledContract,
        deleteEnvironmentVariable: projectDeleteEnvironmentVariableContract,
        updateEnvironmentVariables: projectUpdateEnvironmentVariablesContract,
        resolveEnvironmentVariables: projectResolveEnvironmentVariablesContract,
        resolveServiceEnvironmentVariables:
            projectResolveServiceEnvironmentVariablesContract,
        // Service × environment links (which services participate in which env)
        listServiceEnvironmentLinks: projectListServiceEnvironmentLinksContract,
        upsertServiceEnvironmentLink:
            projectUpsertServiceEnvironmentLinkContract,
        // Variable template management
        listVariableTemplates: projectListVariableTemplatesContract,
        getVariableTemplate: projectGetVariableTemplateContract,
        createVariableTemplate: projectCreateVariableTemplateContract,
        updateVariableTemplate: projectUpdateVariableTemplateContract,
        deleteVariableTemplate: projectDeleteVariableTemplateContract,
        // Shared variable groups (PROJ-026): named sets attachable to services
        // and environments; resolve as the `group` layer, below service values.
        listVariableGroups: projectListVariableGroupsContract,
        createVariableGroup: projectCreateVariableGroupContract,
        updateVariableGroup: projectUpdateVariableGroupContract,
        deleteVariableGroup: projectDeleteVariableGroupContract,
        attachVariableGroup: projectAttachVariableGroupContract,
        detachVariableGroup: projectDetachVariableGroupContract,
        // Configuration
        getGeneralConfig: projectGetGeneralConfigContract,
        updateGeneralConfig: projectUpdateGeneralConfigContract,
        getEnvironmentConfig: projectGetEnvironmentConfigContract,
        updateEnvironmentConfig: projectUpdateEnvironmentConfigContract,
        getDeploymentConfig: projectGetDeploymentConfigContract,
        updateDeploymentConfig: projectUpdateDeploymentConfigContract,
        getSecurityConfig: projectGetSecurityConfigContract,
        updateSecurityConfig: projectUpdateSecurityConfigContract,
        getResourceConfig: projectGetResourceConfigContract,
        updateResourceConfig: projectUpdateResourceConfigContract,
        getNotificationConfig: projectGetNotificationConfigContract,
        updateNotificationConfig: projectUpdateNotificationConfigContract,
        // Environment status and monitoring
        getEnvironmentStatus: projectGetEnvironmentStatusContract,
        getAllEnvironmentStatuses: projectGetAllEnvironmentStatusesContract,
        refreshEnvironmentStatus: projectRefreshEnvironmentStatusContract,
        streamQuery: projectQueryStreamContract,
        // Network configuration (DNS provider + zone + records)
        getNetwork: projectGetNetworkContract,
        updateNetwork: projectUpdateNetworkContract,
        // Deployment rules (branch/glob → deploy | preview | skip)
        listDeploymentRules: projectListDeploymentRulesContract,
        createDeploymentRule: projectCreateDeploymentRuleContract,
        updateDeploymentRule: projectUpdateDeploymentRuleContract,
        deleteDeploymentRule: projectDeleteDeploymentRuleContract,
    })

export type ProjectContract = typeof projectContract

export * from './list'
export * from './archive'
export * from './restore'
export * from './findById'
export * from './create/create'
export * from './update'
export * from './plan'
export * from './delete'
export * from './collaborators'
export * from './environments'
export * from './environment-variables'
export * from './service-environment-links'
export * from './templates'
export * from './variable-groups'
export * from './config'
export * from './utils'
export * from './stream'
export * from './network'
export * from './deployment-rules'
