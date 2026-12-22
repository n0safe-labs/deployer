import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    deploymentApproveContract,
    deploymentBreakGlassContract,
    deploymentGetApprovalContract,
    deploymentListPendingApprovalsContract,
    deploymentRejectContract,
} from './approval'
import {
    deploymentCanaryAbortContract,
    deploymentCanaryPromoteContract,
} from './canary'
import {
    deploymentReleaseSetCreateContract,
    deploymentReleaseSetGetContract,
    deploymentReleaseSetListContract,
} from './cascade'
import {
    deploymentCompilePlanContract,
    deploymentCompilePlanPreviewContract,
    deploymentCompileRollbackEdgesContract,
} from './compiler'
import {
    deploymentFindByIdContract,
    deploymentDeleteContract,
    deploymentTriggerContract,
    deploymentTriggerAsSystemContract,
    deploymentTriggerFromEventContract,
    deploymentUploadBundleContract,
    deploymentCancelContract,
    deploymentRollbackContract,
    deploymentPromoteContract,
    deploymentGetLogsContract,
    deploymentProbeHealthContract,
    deploymentDownloadLogsContract,
    deploymentRetryContract,
    deploymentGetRollbackHistoryContract,
    deploymentReconcileOrphansContract,
    deploymentScaleContract,
} from './crud'
import { deploymentDeployHookContract } from './deploy-hook'
import {
    deploymentCompareContract,
    deploymentRedeployContract,
    deploymentRedeployPlanContract,
    deploymentTimelineContract,
} from './depth'
import { deploymentDryRunContract } from './dry-run'
import {
    deploymentCancelExecutionContract,
    deploymentGetExecutionCheckpointByRunContract,
    deploymentGetExecutionCheckpointContract,
    deploymentResumeExecutionContract,
} from './execution'
import {
    deploymentCheckImageAutoUpdateContract,
    deploymentCompareImageUpdateContract,
} from './image-auto-update'
import {
    deploymentEmitNodeLifecycleEventContract,
    deploymentListNodeLifecycleEventsContract,
    deploymentNodeLifecycleEventsStreamContract,
} from './lifecycle-events'
import { deploymentListContract } from './list'
import {
    deploymentPassportContract,
    deploymentReplayContract,
    deploymentRollbackFromManifestContract,
} from './passport'
import {
    deploymentCreateCompiledPlanSnapshotContract,
    deploymentGetCompiledPlanSnapshotByRunContract,
    deploymentGetCompiledPlanSnapshotContract,
    deploymentListCompiledPlanSnapshotsContract,
} from './plan-snapshot'
import {
    deploymentPreviewSleepContract,
    deploymentPreviewWakeContract,
} from './preview-lifecycle'
import {
    deployPreviewRunContract,
    listServicePreviewsContract,
    previewTeardownContract,
    promoteServicePreviewContract,
    teardownPreviewRunContract,
} from './previews'
import {
    deploymentGetTemplateProvenanceByRunContract,
    deploymentGetTemplateProvenanceContract,
    deploymentUpsertTemplateProvenanceContract,
} from './provenance'
import {
    deploymentQueueClaimJobsContract,
    deploymentQueueCompleteJobContract,
    deploymentQueueConcurrencyContract,
    deploymentQueueEnqueueJobContract,
    deploymentQueueFailJobContract,
    deploymentQueueFindJobByIdContract,
    deploymentQueueListJobsContract,
    deploymentQueueFindDeadLetterJobByIdContract,
    deploymentQueueHeartbeatJobContract,
    deploymentQueueListDeadLetterJobsContract,
    deploymentQueueReplayDeadLetterJobContract,
} from './queue'
import { deploymentRedeployStatusContract } from './redeploy'
import {
    deploymentListRetryPoliciesContract,
    deploymentResolveRetryPolicyContract,
    deploymentUpdateRetryPolicyContract,
} from './retry-policy'
import { deploymentScalePreviewContract } from './scale'
import {
    deploymentApplyPhaseTransitionContract,
    deploymentListPhaseTransitionsContract,
    deploymentValidatePhaseTransitionContract,
} from './state-machine'
import {
    deploymentStreamContract,
    serviceDeploymentsStreamContract,
    deploymentQueryStreamContract,
    deploymentStreamsListContract,
    deploymentStreamFindByIdContract,
} from './stream'
import { deploymentWindowContract } from './window'

/**
 * Peer-only procedures: called by another SERVICE with a system-actor claim, never by a session.
 * Kept out of `deploymentContract` because that router's inferred declaration type already sits at
 * the compiler's serialization limit; a separate contract is also the truer boundary.
 */
export const deploymentPeerContract = oc
    .meta(openapi({ tags: ['Deployment (peer)'], prefix: '/deployments' }))
    .router({
        triggerAsSystem: deploymentTriggerAsSystemContract,
        previewSleep: deploymentPreviewSleepContract,
        previewWake: deploymentPreviewWakeContract,
    })

export const deploymentContract = oc
    .meta(openapi({ tags: ['Deployment'], prefix: '/deployments' }))
    .router({
        list: deploymentListContract,
        // `/window-summary` is a literal sibling of `GET /deployments/:id`; the
        // controller that declares it is registered before `DeploymentController`.
        windowSummary: deploymentWindowContract,
        redeployStatus: deploymentRedeployStatusContract,
        findById: deploymentFindByIdContract,
        listServicePreviews: listServicePreviewsContract,
        promoteServicePreview: promoteServicePreviewContract,
        teardownPreview: previewTeardownContract,
        deployPreviewRun: deployPreviewRunContract,
        teardownPreviewRun: teardownPreviewRunContract,
        // `/reconcile-orphans` is a literal peer of `POST /deployments/:serviceId`;
        // the controller declares it BEFORE `trigger` so the param route cannot capture it.
        reconcileOrphans: deploymentReconcileOrphansContract,
        scale: deploymentScaleContract,
        scalePreview: deploymentScalePreviewContract,
        deployHook: deploymentDeployHookContract,
        // `/dry-run` is a literal peer of `POST /deployments/:serviceId`;
        // declared here so the param route cannot capture it.
        dryRun: deploymentDryRunContract,
        checkImageAutoUpdate: deploymentCheckImageAutoUpdateContract,
        compareImageUpdate: deploymentCompareImageUpdateContract,
        timeline: deploymentTimelineContract,
        compare: deploymentCompareContract,
        redeployPlan: deploymentRedeployPlanContract,
        redeploy: deploymentRedeployContract,
        trigger: deploymentTriggerContract,
        triggerFromEvent: deploymentTriggerFromEventContract,
        uploadBundle: deploymentUploadBundleContract,
        cancel: deploymentCancelContract,
        rollback: deploymentRollbackContract,
        promote: deploymentPromoteContract,
        canaryPromote: deploymentCanaryPromoteContract,
        canaryAbort: deploymentCanaryAbortContract,
        getLogs: deploymentGetLogsContract,
        downloadLogs: deploymentDownloadLogsContract,
        delete: deploymentDeleteContract,
        stream: deploymentStreamContract,
        streamService: serviceDeploymentsStreamContract,
        streamQuery: deploymentQueryStreamContract,
        streamsList: deploymentStreamsListContract,
        streamFindById: deploymentStreamFindByIdContract,
        retry: deploymentRetryContract,
        replay: deploymentReplayContract,
        rollbackFromManifest: deploymentRollbackFromManifestContract,
        getPassport: deploymentPassportContract,
        probeHealth: deploymentProbeHealthContract,
        getApproval: deploymentGetApprovalContract,
        listPendingApprovals: deploymentListPendingApprovalsContract,
        approve: deploymentApproveContract,
        reject: deploymentRejectContract,
        breakGlass: deploymentBreakGlassContract,
        getRollbackHistory: deploymentGetRollbackHistoryContract,
        getTemplateProvenance: deploymentGetTemplateProvenanceContract,
        upsertTemplateProvenance: deploymentUpsertTemplateProvenanceContract,
        getTemplateProvenanceByRun:
            deploymentGetTemplateProvenanceByRunContract,
        createCompiledPlanSnapshot:
            deploymentCreateCompiledPlanSnapshotContract,
        listCompiledPlanSnapshots: deploymentListCompiledPlanSnapshotsContract,
        getCompiledPlanSnapshot: deploymentGetCompiledPlanSnapshotContract,
        getCompiledPlanSnapshotByRun:
            deploymentGetCompiledPlanSnapshotByRunContract,
        compilePlan: deploymentCompilePlanContract,
        compilePlanPreview: deploymentCompilePlanPreviewContract,
        compileRollbackEdges: deploymentCompileRollbackEdgesContract,
        queueEnqueueJob: deploymentQueueEnqueueJobContract,
        queueClaimJobs: deploymentQueueClaimJobsContract,
        queueHeartbeatJob: deploymentQueueHeartbeatJobContract,
        queueCompleteJob: deploymentQueueCompleteJobContract,
        queueFailJob: deploymentQueueFailJobContract,
        queueFindJobById: deploymentQueueFindJobByIdContract,
        queueListJobs: deploymentQueueListJobsContract,
        queueListDeadLetterJobs: deploymentQueueListDeadLetterJobsContract,
        queueFindDeadLetterJobById:
            deploymentQueueFindDeadLetterJobByIdContract,
        queueReplayDeadLetterJob: deploymentQueueReplayDeadLetterJobContract,
        queueConcurrency: deploymentQueueConcurrencyContract,
        listRetryPolicies: deploymentListRetryPoliciesContract,
        resolveRetryPolicy: deploymentResolveRetryPolicyContract,
        updateRetryPolicy: deploymentUpdateRetryPolicyContract,
        cancelExecution: deploymentCancelExecutionContract,
        resumeExecution: deploymentResumeExecutionContract,
        getExecutionCheckpoint: deploymentGetExecutionCheckpointContract,
        getExecutionCheckpointByRun:
            deploymentGetExecutionCheckpointByRunContract,
        emitNodeLifecycleEvent: deploymentEmitNodeLifecycleEventContract,
        listNodeLifecycleEvents: deploymentListNodeLifecycleEventsContract,
        streamNodeLifecycleEvents: deploymentNodeLifecycleEventsStreamContract,
        listPhaseTransitions: deploymentListPhaseTransitionsContract,
        validatePhaseTransition: deploymentValidatePhaseTransitionContract,
        applyPhaseTransition: deploymentApplyPhaseTransitionContract,
        createReleaseSet: deploymentReleaseSetCreateContract,
        getReleaseSet: deploymentReleaseSetGetContract,
        listReleaseSets: deploymentReleaseSetListContract,
    })

export type DeploymentContract = typeof deploymentContract

export * from './list'
export * from './redeploy'
export * from './image-auto-update'
export * from './approval'
export * from './canary'
export * from './crud'
export * from './scale'
export * from './depth'
export * from './window'
export * from './dry-run'
export * from './settings-impact'
export * from './previews'
export * from './preview-lifecycle'
export * from './release-gate'
export * from './stream'
export * from './provenance'
export * from './plan-snapshot'
export * from './passport'
export * from './compiler'
export * from './queue'
export * from './retry-policy'
export * from './execution'
export * from './lifecycle-events'
export * from './state-machine'
export * from './deploy-hook'
export * from './volume-backups'
export * from './cascade'
