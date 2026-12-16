/**
 * GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Regenerate with `bun run sdk:generate` (packages/sdk/scripts/generate-sdk.ts).
 * Source document: apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json (fnv1a64:b80f869bfb23237c).
 * Operations generated: 1058.
 * Refused operations (generator refused these; see report):
 * - uploads.create (POST /uploads/archives): uploads.create (POST /uploads/archives) has no application/json request body schema (content types: multipart/form-data)
 */

import { combineSignals } from '@deployer/orpc-utils/client/fetch-with-timeout'
import {
    httpErrorFromResponse,
    normalizeError,
    parseErrorBody,
} from '../transport/errors'
import {
    appendQuery,
    authHeaders,
    joinUrl,
    normalizeBaseUrl,
} from '../transport/http'
import { openSse, streamErrorFromFrame } from '../transport/sse'

import type { FetchLike, QueryValue } from '../transport/http'
import type {
    AccessAuditExportRequest,
    AccessAuditExportResponse,
    AccessAuditListRequest,
    AccessAuditListResponse,
    AccessDecisionLogRequest,
    AccessDecisionLogResponse,
    AccessEffectiveRequest,
    AccessEffectiveResponse,
    AccessInvitationsAcceptRequest,
    AccessInvitationsAcceptResponse,
    AccessInvitationsCreateRequest,
    AccessInvitationsCreateResponse,
    AccessInvitationsListResponse,
    AccessInvitationsPreviewRequest,
    AccessInvitationsPreviewResponse,
    AccessInvitationsResendRequest,
    AccessInvitationsResendResponse,
    AccessInvitationsRevokeRequest,
    AccessInvitationsRevokeResponse,
    AccessKeysCreateRequest,
    AccessKeysCreateResponse,
    AccessKeysListResponse,
    AccessKeysRenameRequest,
    AccessKeysRenameResponse,
    AccessKeysRevokeRequest,
    AccessKeysRevokeResponse,
    AccessKeysRotateRequest,
    AccessKeysRotateResponse,
    AccessOverviewResponse,
    AccessReviewCancelRequest,
    AccessReviewCancelResponse,
    AccessReviewCompleteRequest,
    AccessReviewCompleteResponse,
    AccessReviewCreateRequest,
    AccessReviewCreateResponse,
    AccessReviewDecideRequest,
    AccessReviewDecideResponse,
    AccessReviewExportRequest,
    AccessReviewExportResponse,
    AccessReviewGetRequest,
    AccessReviewGetResponse,
    AccessReviewListRequest,
    AccessReviewListResponse,
    AccessReviewRemindRequest,
    AccessReviewRemindResponse,
    AccessReviewRemindersRequest,
    AccessReviewRemindersResponse,
    AccessReviewRetryRequest,
    AccessReviewRetryResponse,
    AccessReviewReviewersResponse,
    AccessReviewStartRequest,
    AccessReviewStartResponse,
    AccessRolesAssignRequest,
    AccessRolesAssignResponse,
    AccessRolesAssignmentsRequest,
    AccessRolesAssignmentsResponse,
    AccessRolesCreateRequest,
    AccessRolesCreateResponse,
    AccessRolesDeleteRequest,
    AccessRolesDeleteResponse,
    AccessRolesEffectiveRequest,
    AccessRolesEffectiveResponse,
    AccessRolesListResponse,
    AccessRolesScopeOptionsResponse,
    AccessRolesTemplateDiffRequest,
    AccessRolesTemplateDiffResponse,
    AccessRolesTemplatesRequest,
    AccessRolesTemplatesResponse,
    AccessRolesUnassignRequest,
    AccessRolesUnassignResponse,
    AccessRolesUpdateRequest,
    AccessRolesUpdateResponse,
    AccessSimulateRequest,
    AccessSimulateResponse,
    AccessUsersDeleteRequest,
    AccessUsersDeleteResponse,
    AccessUsersGetRequest,
    AccessUsersGetResponse,
    AccessUsersListRequest,
    AccessUsersListResponse,
    AccessUsersRevokeAllSessionsRequest,
    AccessUsersRevokeAllSessionsResponse,
    AccessUsersRevokeSessionRequest,
    AccessUsersRevokeSessionResponse,
    AccessUsersSetPasswordRequest,
    AccessUsersSetPasswordResponse,
    AccessUsersSetRoleRequest,
    AccessUsersSetRoleResponse,
    AccessUsersSetSuspensionRequest,
    AccessUsersSetSuspensionResponse,
    ActivityListRequest,
    ActivityListResponse,
    ActivityWatchesListRequest,
    ActivityWatchesListResponse,
    ActivityWatchesUnwatchRequest,
    ActivityWatchesUnwatchResponse,
    ActivityWatchesWatchRequest,
    ActivityWatchesWatchResponse,
    AiControlResponse,
    AiControlSetRequest,
    AiControlSetResponse,
    AiStatusResponse,
    AiSuggestRequest,
    AiSuggestResponse,
    AiSuggestionRequest,
    AiSuggestionResponse,
    AiSuggestionsRequest,
    AiSuggestionsResponse,
    AiUsageRequest,
    AiUsageResponse,
    AlertsCreateMaintenanceRequest,
    AlertsCreateMaintenanceResponse,
    AlertsCreateRuleRequest,
    AlertsCreateRuleResponse,
    AlertsCreateSilenceRequest,
    AlertsCreateSilenceResponse,
    AlertsDeleteMaintenanceRequest,
    AlertsDeleteMaintenanceResponse,
    AlertsDeleteRuleRequest,
    AlertsDeleteRuleResponse,
    AlertsDeleteSilenceRequest,
    AlertsDeleteSilenceResponse,
    AlertsDryRunRuleRequest,
    AlertsDryRunRuleResponse,
    AlertsMaintenanceResponse,
    AlertsRuleHistoryRequest,
    AlertsRuleHistoryResponse,
    AlertsRulesResponse,
    AlertsUpdateMaintenanceRequest,
    AlertsUpdateMaintenanceResponse,
    AlertsUpdateRuleRequest,
    AlertsUpdateRuleResponse,
    AlertsUpdateSilenceRequest,
    AlertsUpdateSilenceResponse,
    AuditDsarErasureRequest,
    AuditDsarErasureResponse,
    AuditDsarExportRequest,
    AuditDsarExportResponse,
    AuditDsarGetRequest,
    AuditDsarGetResponse,
    AuditDsarListRequest,
    AuditDsarListResponse,
    AuditEvidenceGenerateRequest,
    AuditEvidenceGenerateResponse,
    AuditEvidenceGetRequest,
    AuditEvidenceGetResponse,
    AuditEvidenceListRequest,
    AuditEvidenceListResponse,
    AuditEvidenceVerifyRequest,
    AuditEvidenceVerifyResponse,
    AuditExportRequest,
    AuditExportResponse,
    AuditHoldApproveRequest,
    AuditHoldApproveResponse,
    AuditHoldCreateRequest,
    AuditHoldCreateResponse,
    AuditHoldRejectRequest,
    AuditHoldRejectResponse,
    AuditHoldReleaseRequest,
    AuditHoldReleaseResponse,
    AuditHoldsRequest,
    AuditHoldsResponse,
    AuditListRequest,
    AuditListResponse,
    AuditPruneRequest,
    AuditPruneResponse,
    AuditRetentionEnforceAllRequest,
    AuditRetentionEnforceAllResponse,
    AuditRetentionEnforceRequest,
    AuditRetentionEnforceResponse,
    AuditRetentionPoliciesResponse,
    AuditRetentionResponse,
    AuditRetentionUpdateRequest,
    AuditRetentionUpdateResponse,
    AuditVerifyRequest,
    AuditVerifyResponse,
    AuthForgotPasswordRequest,
    AuthForgotPasswordResponse,
    AuthRecoveryStatusResponse,
    AuthResetPasswordRequest,
    AuthResetPasswordResponse,
    AuthSessionResponse,
    BackupsCopyRequest,
    BackupsCopyResponse,
    BackupsCreateRequest,
    BackupsCreateResponse,
    BackupsDeleteRequest,
    BackupsDeleteResponse,
    BackupsDownloadRequest,
    BackupsDownloadResponse,
    BackupsDrillRequest,
    BackupsDrillResponse,
    BackupsListResponse,
    BackupsRestoreRequest,
    BackupsRestoreResponse,
    BackupsRunsRequest,
    BackupsRunsResponse,
    BackupsScheduleResponse,
    BackupsUpdateScheduleRequest,
    BackupsUpdateScheduleResponse,
    BillingAccountsCreateRequest,
    BillingAccountsCreateResponse,
    BillingAccountsGetResponse,
    BillingAccountsPaymentMethodsResponse,
    BillingAccountsUpdateRequest,
    BillingAccountsUpdateResponse,
    BillingBudgetsAlertsRequest,
    BillingBudgetsAlertsResponse,
    BillingBudgetsCreateRequest,
    BillingBudgetsCreateResponse,
    BillingBudgetsEvaluateRequest,
    BillingBudgetsEvaluateResponse,
    BillingBudgetsListResponse,
    BillingBudgetsRemoveRequest,
    BillingBudgetsRemoveResponse,
    BillingBudgetsStatusRequest,
    BillingBudgetsStatusResponse,
    BillingBudgetsUpdateRequest,
    BillingBudgetsUpdateResponse,
    BillingCheckoutCreateRequest,
    BillingCheckoutCreateResponse,
    BillingCheckoutGetRequest,
    BillingCheckoutGetResponse,
    BillingCostCentresAssignRequest,
    BillingCostCentresAssignResponse,
    BillingCostCentresCreateRequest,
    BillingCostCentresCreateResponse,
    BillingCostCentresListResponse,
    BillingCostCentresRemoveRequest,
    BillingCostCentresRemoveResponse,
    BillingCostCentresUnassignRequest,
    BillingCostCentresUnassignResponse,
    BillingCostCentresUpdateRequest,
    BillingCostCentresUpdateResponse,
    BillingInvoicesCreateDraftRequest,
    BillingInvoicesCreateDraftResponse,
    BillingInvoicesExportCsvRequest,
    BillingInvoicesExportCsvResponse,
    BillingInvoicesGetRequest,
    BillingInvoicesGetResponse,
    BillingInvoicesIssueRequest,
    BillingInvoicesIssueResponse,
    BillingInvoicesListRequest,
    BillingInvoicesListResponse,
    BillingInvoicesMarkPaidRequest,
    BillingInvoicesMarkPaidResponse,
    BillingInvoicesMarkUncollectibleRequest,
    BillingInvoicesMarkUncollectibleResponse,
    BillingInvoicesPdfArtifactRequest,
    BillingInvoicesPdfArtifactResponse,
    BillingInvoicesPdfRequest,
    BillingInvoicesPdfResponse,
    BillingInvoicesPreviewRequest,
    BillingInvoicesPreviewResponse,
    BillingInvoicesReconciliationRequest,
    BillingInvoicesReconciliationResponse,
    BillingInvoicesRetryRequest,
    BillingInvoicesRetryResponse,
    BillingInvoicesVoidRequest,
    BillingInvoicesVoidResponse,
    BillingMetaGetResponse,
    BillingPlansApplyChangeRequest,
    BillingPlansApplyChangeResponse,
    BillingPlansChangeHistoryRequest,
    BillingPlansChangeHistoryResponse,
    BillingPlansPreviewChangeRequest,
    BillingPlansPreviewChangeResponse,
    BillingPlansSetPriceRequest,
    BillingPlansSetPriceResponse,
    BillingPriceSheetsActivateRequest,
    BillingPriceSheetsActivateResponse,
    BillingPriceSheetsArchiveRequest,
    BillingPriceSheetsArchiveResponse,
    BillingPriceSheetsCreateRequest,
    BillingPriceSheetsCreateResponse,
    BillingPriceSheetsListRequest,
    BillingPriceSheetsListResponse,
    BillingPriceSheetsUpdateRequest,
    BillingPriceSheetsUpdateResponse,
    BillingShowbackExportCsvRequest,
    BillingShowbackExportCsvResponse,
    BillingShowbackReportRequest,
    BillingShowbackReportResponse,
    BillingSubscriptionsCancelRequest,
    BillingSubscriptionsCancelResponse,
    BillingSubscriptionsChangePlanRequest,
    BillingSubscriptionsChangePlanResponse,
    BillingSubscriptionsGetResponse,
    BillingSubscriptionsResumeRequest,
    BillingSubscriptionsResumeResponse,
    BoardGetResponse,
    BriefAckRequest,
    BriefAckResponse,
    BriefGetResponse,
    BuildServersGetResponse,
    BuildServersStatusResponse,
    BuildServersTestRequest,
    BuildServersTestResponse,
    BuildServersUpdateRequest,
    BuildServersUpdateResponse,
    BuildsArtifactRequest,
    BuildsArtifactResponse,
    BuildsArtifactsRequest,
    BuildsArtifactsResponse,
    BuildsAttemptRequest,
    BuildsAttemptResponse,
    BuildsAttemptsRequest,
    BuildsAttemptsResponse,
    BuildsCapabilitiesResponse,
    BuildsDeleteRegistryTagRequest,
    BuildsDeleteRegistryTagResponse,
    BuildsLogStreamEvent,
    BuildsLogStreamRequest,
    BuildsLogsRequest,
    BuildsLogsResponse,
    BuildsRegistryCredentialsRequest,
    BuildsRegistryCredentialsResponse,
    BuildsRegistryGcRequest,
    BuildsRegistryGcResponse,
    BuildsRegistryImageRequest,
    BuildsRegistryImageResponse,
    BuildsRegistryImagesRequest,
    BuildsRegistryImagesResponse,
    BuildsRemoveRegistryCredentialRequest,
    BuildsRemoveRegistryCredentialResponse,
    BuildsSaveRegistryCredentialRequest,
    BuildsSaveRegistryCredentialResponse,
    BuildsVulnerabilitiesRequest,
    BuildsVulnerabilitiesResponse,
    CdnCreateRequest,
    CdnCreateResponse,
    CdnDeleteRequest,
    CdnDeleteResponse,
    CdnGetRequest,
    CdnGetResponse,
    CdnListRequest,
    CdnListResponse,
    CdnPurgeRequest,
    CdnPurgeResponse,
    CdnPurgesRequest,
    CdnPurgesResponse,
    CdnStatusResponse,
    CdnUpdateRequest,
    CdnUpdateResponse,
    ChatopsConnectionCreateRequest,
    ChatopsConnectionCreateResponse,
    ChatopsConnectionDisableRequest,
    ChatopsConnectionDisableResponse,
    ChatopsConnectionUpdateRequest,
    ChatopsConnectionUpdateResponse,
    ChatopsConnectionsListResponse,
    ChatopsInvocationsListRequest,
    ChatopsInvocationsListResponse,
    CommentsCreateRequest,
    CommentsCreateResponse,
    CommentsHistoryRequest,
    CommentsHistoryResponse,
    CommentsListRequest,
    CommentsListResponse,
    CommentsRemoveRequest,
    CommentsRemoveResponse,
    CommentsUpdateRequest,
    CommentsUpdateResponse,
    ConfigDiffResponse,
    ConfigEffectiveResponse,
    ConfigExportResponse,
    ConfigGetRequest,
    ConfigGetResponse,
    ConfigSetRequest,
    ConfigSetResponse,
    ContainersDetailRequest,
    ContainersDetailResponse,
    ContainersFileCreateDirectoryRequest,
    ContainersFileCreateDirectoryResponse,
    ContainersFileDeleteRequest,
    ContainersFileDeleteResponse,
    ContainersFileReadRequest,
    ContainersFileReadResponse,
    ContainersFileWriteRequest,
    ContainersFileWriteResponse,
    ContainersFilesRequest,
    ContainersFilesResponse,
    ContainersMetricHistoryRequest,
    ContainersMetricHistoryResponse,
    ContainersMetricsEvent,
    ContainersMetricsRequest,
    ContainersProcessSignalRequest,
    ContainersProcessSignalResponse,
    ContainersProcessesRequest,
    ContainersProcessesResponse,
    ContainersTerminalCloseRequest,
    ContainersTerminalCloseResponse,
    ContainersTerminalHistoryRequest,
    ContainersTerminalHistoryResponse,
    ContainersTerminalInputRequest,
    ContainersTerminalInputResponse,
    ContainersTerminalOpenRequest,
    ContainersTerminalOpenResponse,
    ContainersTerminalResizeRequest,
    ContainersTerminalResizeResponse,
    ContainersTerminalSessionsRequest,
    ContainersTerminalSessionsResponse,
    ContainersTerminalStreamEvent,
    ContainersTerminalStreamRequest,
    DatabasesBackupDestinationStatusRequest,
    DatabasesBackupDestinationStatusResponse,
    DatabasesBackupDrillRequest,
    DatabasesBackupDrillResponse,
    DatabasesBackupExecutionListRequest,
    DatabasesBackupExecutionListResponse,
    DatabasesBackupRunRequest,
    DatabasesBackupRunResponse,
    DatabasesBackupScheduleCreateRequest,
    DatabasesBackupScheduleCreateResponse,
    DatabasesBackupScheduleDeleteRequest,
    DatabasesBackupScheduleDeleteResponse,
    DatabasesBackupScheduleEventsRequest,
    DatabasesBackupScheduleEventsResponse,
    DatabasesBackupScheduleListRequest,
    DatabasesBackupScheduleListResponse,
    DatabasesBackupSchedulePauseRequest,
    DatabasesBackupSchedulePauseResponse,
    DatabasesBackupScheduleResumeRequest,
    DatabasesBackupScheduleResumeResponse,
    DatabasesBackupScheduleUpdateRequest,
    DatabasesBackupScheduleUpdateResponse,
    DatabasesBranchesCloneRequest,
    DatabasesBranchesCloneResponse,
    DatabasesBranchesCreateRequest,
    DatabasesBranchesCreateResponse,
    DatabasesBranchesDeleteRequest,
    DatabasesBranchesDeleteResponse,
    DatabasesBranchesExpireRequest,
    DatabasesBranchesExpireResponse,
    DatabasesBranchesGetRequest,
    DatabasesBranchesGetResponse,
    DatabasesBranchesListForSourceRequest,
    DatabasesBranchesListForSourceResponse,
    DatabasesBranchesListRequest,
    DatabasesBranchesListResponse,
    DatabasesConnectionHelperRequest,
    DatabasesConnectionHelperResponse,
    DatabasesConnectionStringRequest,
    DatabasesConnectionStringResponse,
    DatabasesCreateRequest,
    DatabasesCreateResponse,
    DatabasesDeletePlanRequest,
    DatabasesDeletePlanResponse,
    DatabasesDeleteRequest,
    DatabasesDeleteResponse,
    DatabasesFindByIdRequest,
    DatabasesFindByIdResponse,
    DatabasesHaDisableRequest,
    DatabasesHaDisableResponse,
    DatabasesHaEnableRequest,
    DatabasesHaEnableResponse,
    DatabasesHaFailoverRequest,
    DatabasesHaFailoverResponse,
    DatabasesHaStatusRequest,
    DatabasesHaStatusResponse,
    DatabasesHaUpdateRequest,
    DatabasesHaUpdateResponse,
    DatabasesHealthRequest,
    DatabasesHealthResponse,
    DatabasesImportDumpRequest,
    DatabasesImportDumpResponse,
    DatabasesImportExecutionGetRequest,
    DatabasesImportExecutionGetResponse,
    DatabasesImportExecutionListRequest,
    DatabasesImportExecutionListResponse,
    DatabasesImportExecutionStreamEvent,
    DatabasesImportExecutionStreamRequest,
    DatabasesListRequest,
    DatabasesListResponse,
    DatabasesOperationRequest,
    DatabasesOperationResponse,
    DatabasesOperationsRequest,
    DatabasesOperationsResponse,
    DatabasesPitrBaseBackupRequest,
    DatabasesPitrBaseBackupResponse,
    DatabasesPitrDisableRequest,
    DatabasesPitrDisableResponse,
    DatabasesPitrEnableRequest,
    DatabasesPitrEnableResponse,
    DatabasesPitrRestoreHistoryRequest,
    DatabasesPitrRestoreHistoryResponse,
    DatabasesPitrRestorePlanRequest,
    DatabasesPitrRestorePlanResponse,
    DatabasesPitrRestoreRequest,
    DatabasesPitrRestoreResponse,
    DatabasesPitrRollbackRequest,
    DatabasesPitrRollbackResponse,
    DatabasesPitrStatusRequest,
    DatabasesPitrStatusResponse,
    DatabasesPitrWalRequest,
    DatabasesPitrWalResponse,
    DatabasesResizeRequest,
    DatabasesResizeResponse,
    DatabasesRestartRequest,
    DatabasesRestartResponse,
    DatabasesRestoreRequest,
    DatabasesRestoreResponse,
    DatabasesRotateCredentialsRequest,
    DatabasesRotateCredentialsResponse,
    DatabasesStartRequest,
    DatabasesStartResponse,
    DatabasesStopRequest,
    DatabasesStopResponse,
    DatabasesUpgradeEngineRequest,
    DatabasesUpgradeEngineResponse,
    DatabasesVolumeBackupScheduleCreateRequest,
    DatabasesVolumeBackupScheduleCreateResponse,
    DatabasesVolumeBackupScheduleDeleteRequest,
    DatabasesVolumeBackupScheduleDeleteResponse,
    DatabasesVolumeBackupScheduleListRequest,
    DatabasesVolumeBackupScheduleListResponse,
    DatabasesVolumeBackupScheduleRunRequest,
    DatabasesVolumeBackupScheduleRunResponse,
    DatabasesVolumeBackupScheduleRunsRequest,
    DatabasesVolumeBackupScheduleRunsResponse,
    DatabasesVolumeBackupScheduleUpdateRequest,
    DatabasesVolumeBackupScheduleUpdateResponse,
    DeclarativeApplyRequest,
    DeclarativeApplyResponse,
    DeclarativeDriftRequest,
    DeclarativeDriftResponse,
    DeclarativeEnvironmentsCloneRequest,
    DeclarativeEnvironmentsCloneResponse,
    DeclarativeEnvironmentsListRequest,
    DeclarativeEnvironmentsListResponse,
    DeclarativeEnvironmentsPauseRequest,
    DeclarativeEnvironmentsPauseResponse,
    DeclarativeEnvironmentsPromoteRequest,
    DeclarativeEnvironmentsPromoteResponse,
    DeclarativeHistoryRequest,
    DeclarativeHistoryResponse,
    DeclarativeMatrixCopyRequest,
    DeclarativeMatrixCopyResponse,
    DeclarativeMatrixPreviewRequest,
    DeclarativeMatrixPreviewResponse,
    DeclarativeMatrixReadRequest,
    DeclarativeMatrixReadResponse,
    DeclarativeMatrixSaveRequest,
    DeclarativeMatrixSaveResponse,
    DeclarativePlanRequest,
    DeclarativePlanResponse,
    DeclarativeSecretsCreateRequest,
    DeclarativeSecretsCreateResponse,
    DeclarativeSecretsListRequest,
    DeclarativeSecretsListResponse,
    DeclarativeSecretsRemoveRequest,
    DeclarativeSecretsRemoveResponse,
    DevSessionsCurrentRequest,
    DevSessionsCurrentResponse,
    DevSessionsHeartbeatRequest,
    DevSessionsHeartbeatResponse,
    DevSessionsHistoryRequest,
    DevSessionsHistoryResponse,
    DevSessionsSetCapabilityRequest,
    DevSessionsSetCapabilityResponse,
    DevSessionsStartRequest,
    DevSessionsStartResponse,
    DevSessionsStopRequest,
    DevSessionsStopResponse,
    DiagnosticsCollectRequest,
    DiagnosticsCollectResponse,
    DiagnosticsDownloadRequest,
    DiagnosticsDownloadResponse,
    DiagnosticsGetRequest,
    DiagnosticsGetResponse,
    DiagnosticsListRequest,
    DiagnosticsListResponse,
    DiagnosticsUploadRequest,
    DiagnosticsUploadResponse,
    DockerCleanupPolicyResponse,
    DockerCleanupRunDetailRequest,
    DockerCleanupRunDetailResponse,
    DockerCleanupRunRequest,
    DockerCleanupRunResponse,
    DockerCleanupRunsRequest,
    DockerCleanupRunsResponse,
    DockerCleanupStatusResponse,
    DockerCleanupUpdatePolicyRequest,
    DockerCleanupUpdatePolicyResponse,
    EdgeCreateRequest,
    EdgeCreateResponse,
    EdgeDeleteRequest,
    EdgeDeleteResponse,
    EdgeDeployRequest,
    EdgeDeployResponse,
    EdgeDeploymentsRequest,
    EdgeDeploymentsResponse,
    EdgeGetRequest,
    EdgeGetResponse,
    EdgeListRequest,
    EdgeListResponse,
    EdgeRollbackRequest,
    EdgeRollbackResponse,
    EdgeUpdateRequest,
    EdgeUpdateResponse,
    EdgeVersionsRequest,
    EdgeVersionsResponse,
    EmailStatusResponse,
    EmailTestRequest,
    EmailTestResponse,
    EmailUpdateRequest,
    EmailUpdateResponse,
    EnvironmentsCloneCloneManifestRequest,
    EnvironmentsCloneCloneManifestResponse,
    EnvironmentsDiffDiffRequest,
    EnvironmentsDiffDiffResponse,
    EnvironmentsMatrixClearOverrideRequest,
    EnvironmentsMatrixClearOverrideResponse,
    EnvironmentsMatrixGetRequest,
    EnvironmentsMatrixGetResponse,
    EnvironmentsMatrixSetDefaultRequest,
    EnvironmentsMatrixSetDefaultResponse,
    EnvironmentsMatrixSetOverrideRequest,
    EnvironmentsMatrixSetOverrideResponse,
    EnvironmentsPauseGetStateRequest,
    EnvironmentsPauseGetStateResponse,
    EnvironmentsPausePauseRequest,
    EnvironmentsPausePauseResponse,
    EnvironmentsPauseResumeRequest,
    EnvironmentsPauseResumeResponse,
    FlagsCreateRequest,
    FlagsCreateResponse,
    FlagsDeleteRequest,
    FlagsDeleteResponse,
    FlagsEvaluateRequest,
    FlagsEvaluateResponse,
    FlagsEventsRequest,
    FlagsEventsResponse,
    FlagsGetRequest,
    FlagsGetResponse,
    FlagsListRequest,
    FlagsListResponse,
    FlagsUpdateRequest,
    FlagsUpdateResponse,
    FleetActivityRequest,
    FleetActivityResponse,
    FleetActivityStreamEvent,
    FleetActivityStreamRequest,
    FleetAdmissionsRequest,
    FleetAdmissionsResponse,
    FleetApplyNodeLifecycleRequest,
    FleetApplyNodeLifecycleResponse,
    FleetChangeNodeRequest,
    FleetChangeNodeResponse,
    FleetContainerActionRequest,
    FleetContainerActionResponse,
    FleetContainerLogsRequest,
    FleetContainerLogsResponse,
    FleetContainersRequest,
    FleetContainersResponse,
    FleetDeleteAllocationRequest,
    FleetDeleteAllocationResponse,
    FleetEventRetentionResponse,
    FleetForceUpdateSwarmServiceRequest,
    FleetForceUpdateSwarmServiceResponse,
    FleetImageScanEvent,
    FleetImageScanHistoryRequest,
    FleetImageScanHistoryResponse,
    FleetImageScanPolicyResponse,
    FleetImageScanRequest,
    FleetImageScanRollupResponse,
    FleetImagesRequest,
    FleetImagesResponse,
    FleetIssueGuestRequest,
    FleetIssueGuestResponse,
    FleetIssueJoinTokenRequest,
    FleetIssueJoinTokenResponse,
    FleetMembershipRequest,
    FleetMembershipResponse,
    FleetNodeEvacuationResponse,
    FleetNodeRequest,
    FleetNodeResponse,
    FleetOverviewResponse,
    FleetPlanRegionFailoverRequest,
    FleetPlanRegionFailoverResponse,
    FleetPlatformServicesResponse,
    FleetPreviewNodeLifecycleRequest,
    FleetPreviewNodeLifecycleResponse,
    FleetPruneImagesRequest,
    FleetPruneImagesResponse,
    FleetPullImageRequest,
    FleetPullImageResponse,
    FleetRegionFailoverDecisionsRequest,
    FleetRegionFailoverDecisionsResponse,
    FleetRemoveSwarmServiceRequest,
    FleetRemoveSwarmServiceResponse,
    FleetRemoveVolumeRequest,
    FleetRemoveVolumeResponse,
    FleetResolveAdmissionRequest,
    FleetResolveAdmissionResponse,
    FleetRetryOverlayRequest,
    FleetRetryOverlayResponse,
    FleetRevokeGuestRequest,
    FleetRevokeGuestResponse,
    FleetRevokeJoinTokenRequest,
    FleetRevokeJoinTokenResponse,
    FleetRollbackSwarmServiceRequest,
    FleetRollbackSwarmServiceResponse,
    FleetSaveAllocationRequest,
    FleetSaveAllocationResponse,
    FleetScaleSwarmServiceRequest,
    FleetScaleSwarmServiceResponse,
    FleetServiceProvenanceRequest,
    FleetServiceProvenanceResponse,
    FleetSetCapacityRequest,
    FleetSetCapacityResponse,
    FleetSwarmEventsRequest,
    FleetSwarmEventsResponse,
    FleetSwarmNetworksRequest,
    FleetSwarmNetworksResponse,
    FleetSwarmServiceRequest,
    FleetSwarmServiceResponse,
    FleetSwarmServicesResponse,
    FleetTasksRequest,
    FleetTasksResponse,
    FleetTriggerNodeEvacuationRequest,
    FleetTriggerNodeEvacuationResponse,
    FleetUpdateEventRetentionRequest,
    FleetUpdateEventRetentionResponse,
    FleetUpdateImageScanPolicyRequest,
    FleetUpdateImageScanPolicyResponse,
    FleetUpdateNodeRequest,
    FleetUpdateNodeResponse,
    FleetVolumesRequest,
    FleetVolumesResponse,
    GroupAccessCreateRequest,
    GroupAccessCreateResponse,
    GroupAccessEffectiveRequest,
    GroupAccessEffectiveResponse,
    GroupAccessListRequest,
    GroupAccessListResponse,
    GroupAccessRemoveRequest,
    GroupAccessRemoveResponse,
    GroupAccessUpdateRequest,
    GroupAccessUpdateResponse,
    GroupsCreateRequest,
    GroupsCreateResponse,
    GroupsDeclareEnvironmentRequest,
    GroupsDeclareEnvironmentResponse,
    GroupsDependenciesAddRequest,
    GroupsDependenciesAddResponse,
    GroupsDependenciesEffectiveRequest,
    GroupsDependenciesEffectiveResponse,
    GroupsDependenciesListRequest,
    GroupsDependenciesListResponse,
    GroupsDependenciesRemoveRequest,
    GroupsDependenciesRemoveResponse,
    GroupsDomainsRequest,
    GroupsDomainsResponse,
    GroupsMoveServiceRequest,
    GroupsMoveServiceResponse,
    GroupsRemoveEnvironmentRequest,
    GroupsRemoveEnvironmentResponse,
    GroupsRemoveRequest,
    GroupsRemoveResponse,
    GroupsResetSettingRequest,
    GroupsResetSettingResponse,
    GroupsSaveRequest,
    GroupsSaveResponse,
    GroupsSchemaResponse,
    GroupsSetBlueprintRequest,
    GroupsSetBlueprintResponse,
    GroupsSetSettingRequest,
    GroupsSetSettingResponse,
    GroupsSettingsExplainRequest,
    GroupsSettingsExplainResponse,
    GroupsSettingsPatchRequest,
    GroupsSettingsPatchResponse,
    GroupsSettingsReadRequest,
    GroupsSettingsReadResponse,
    GroupsSyncRequest,
    GroupsSyncResponse,
    GroupsTreeRequest,
    GroupsTreeResponse,
    GroupsUpdateEnvironmentRequest,
    GroupsUpdateEnvironmentResponse,
    GroupsUpdateRequest,
    GroupsUpdateResponse,
    HealthStatusResponse,
    I18nGetPreferenceResponse,
    I18nSetPreferenceRequest,
    I18nSetPreferenceResponse,
    IdentitySsoDomainsCreateChallengeRequest,
    IdentitySsoDomainsCreateChallengeResponse,
    IdentitySsoDomainsListResponse,
    IdentitySsoDomainsRemoveRequest,
    IdentitySsoDomainsRemoveResponse,
    IdentitySsoDomainsVerifyRequest,
    IdentitySsoDomainsVerifyResponse,
    IdentitySsoProvidersCreateRequest,
    IdentitySsoProvidersCreateResponse,
    IdentitySsoProvidersListResponse,
    IdentitySsoProvidersProbeRequest,
    IdentitySsoProvidersProbeResponse,
    IdentitySsoProvidersReloadRequest,
    IdentitySsoProvidersReloadResponse,
    IdentitySsoProvidersRemoveRequest,
    IdentitySsoProvidersRemoveResponse,
    IdentitySsoProvidersStatusResponse,
    IdentitySsoProvidersUpdateRequest,
    IdentitySsoProvidersUpdateResponse,
    IdentitySsoPublicProvidersResponse,
    IdentitySsoScimGroupsListRequest,
    IdentitySsoScimGroupsListResponse,
    IdentitySsoScimGroupsSetRoleRequest,
    IdentitySsoScimGroupsSetRoleResponse,
    IdentitySsoScimTokensCreateRequest,
    IdentitySsoScimTokensCreateResponse,
    IdentitySsoScimTokensListResponse,
    IdentitySsoScimTokensRevokeRequest,
    IdentitySsoScimTokensRevokeResponse,
    IdentitySsoSecurityPolicyGetResponse,
    IdentitySsoSecurityPolicyUpdateRequest,
    IdentitySsoSecurityPolicyUpdateResponse,
    InboxApprovalDecideRequest,
    InboxApprovalDecideResponse,
    InboxApprovalListResponse,
    InboxAttentionAssignRequest,
    InboxAttentionAssignResponse,
    InboxAttentionListRequest,
    InboxAttentionListResponse,
    InboxAttentionSnoozeRequest,
    InboxAttentionSnoozeResponse,
    InboxBellResponse,
    InboxDismissRequest,
    InboxDismissResponse,
    InboxIncidentAckRequest,
    InboxIncidentAckResponse,
    InboxIncidentCloseRequest,
    InboxIncidentCloseResponse,
    InboxIncidentGetRequest,
    InboxIncidentGetResponse,
    InboxIncidentListRequest,
    InboxIncidentListResponse,
    InboxIncidentNoteRequest,
    InboxIncidentNoteResponse,
    InboxIncidentPostmortemActionCreateRequest,
    InboxIncidentPostmortemActionCreateResponse,
    InboxIncidentPostmortemActionDeleteRequest,
    InboxIncidentPostmortemActionDeleteResponse,
    InboxIncidentPostmortemActionUpdateRequest,
    InboxIncidentPostmortemActionUpdateResponse,
    InboxIncidentPostmortemApproveRequest,
    InboxIncidentPostmortemApproveResponse,
    InboxIncidentPostmortemCreateRequest,
    InboxIncidentPostmortemCreateResponse,
    InboxIncidentPostmortemGetRequest,
    InboxIncidentPostmortemGetResponse,
    InboxIncidentPostmortemPublishRequest,
    InboxIncidentPostmortemPublishResponse,
    InboxIncidentPostmortemUpdateRequest,
    InboxIncidentPostmortemUpdateResponse,
    InboxIncidentVerifyRequest,
    InboxIncidentVerifyResponse,
    InboxListRequest,
    InboxListResponse,
    InboxMarkSeenRequest,
    InboxMarkSeenResponse,
    InboxRestoreRequest,
    InboxRestoreResponse,
    InboxSnoozeRequest,
    InboxSnoozeResponse,
    IngressChainsCreateRequest,
    IngressChainsCreateResponse,
    IngressChainsGetRequest,
    IngressChainsGetResponse,
    IngressChainsListResponse,
    IngressChainsPreviewRequest,
    IngressChainsPreviewResponse,
    IngressChainsRemoveRequest,
    IngressChainsRemoveResponse,
    IngressChainsUpdateRequest,
    IngressChainsUpdateResponse,
    IngressCompiledRequest,
    IngressCompiledResponse,
    IngressCreateRequest,
    IngressCreateResponse,
    IngressDeleteValueRequest,
    IngressDeleteValueResponse,
    IngressGetRequest,
    IngressGetResponse,
    IngressKindsResponse,
    IngressListResponse,
    IngressPreviewRequest,
    IngressPreviewResponse,
    IngressPublishRequest,
    IngressPublishResponse,
    IngressRemoveRequest,
    IngressRemoveResponse,
    IngressRollbackRequest,
    IngressRollbackResponse,
    IngressRoutesCreateRequest,
    IngressRoutesCreateResponse,
    IngressRoutesGetRequest,
    IngressRoutesGetResponse,
    IngressRoutesListResponse,
    IngressRoutesRemoveRequest,
    IngressRoutesRemoveResponse,
    IngressRoutesUpdateRequest,
    IngressRoutesUpdateResponse,
    IngressSnapshotsRequest,
    IngressSnapshotsResponse,
    IngressUpdateRequest,
    IngressUpdateResponse,
    IngressUpsertValueRequest,
    IngressUpsertValueResponse,
    IngressValuesRequest,
    IngressValuesResponse,
    IntegrationsBitbucketAccountCreateRequest,
    IntegrationsBitbucketAccountCreateResponse,
    IntegrationsBitbucketAccountDeleteRequest,
    IntegrationsBitbucketAccountDeleteResponse,
    IntegrationsBitbucketAccountUpdateRequest,
    IntegrationsBitbucketAccountUpdateResponse,
    IntegrationsBitbucketBranchesRequest,
    IntegrationsBitbucketBranchesResponse,
    IntegrationsBitbucketReposRequest,
    IntegrationsBitbucketReposResponse,
    IntegrationsBitbucketTagsRequest,
    IntegrationsBitbucketTagsResponse,
    IntegrationsBitbucketWorkspacesRequest,
    IntegrationsBitbucketWorkspacesResponse,
    IntegrationsChannelCreateRequest,
    IntegrationsChannelCreateResponse,
    IntegrationsChannelDeleteRequest,
    IntegrationsChannelDeleteResponse,
    IntegrationsChannelTestRequest,
    IntegrationsChannelTestResponse,
    IntegrationsChannelUpdateRequest,
    IntegrationsChannelUpdateResponse,
    IntegrationsChannelsResponse,
    IntegrationsDeliveriesRequest,
    IntegrationsDeliveriesResponse,
    IntegrationsGitProvidersGetRequest,
    IntegrationsGitProvidersGetResponse,
    IntegrationsGitProvidersListResponse,
    IntegrationsGiteaAccountCreateRequest,
    IntegrationsGiteaAccountCreateResponse,
    IntegrationsGiteaAccountDeleteRequest,
    IntegrationsGiteaAccountDeleteResponse,
    IntegrationsGiteaAccountUpdateRequest,
    IntegrationsGiteaAccountUpdateResponse,
    IntegrationsGithubAppCheckRequest,
    IntegrationsGithubAppCheckResponse,
    IntegrationsGithubAppCreateRequest,
    IntegrationsGithubAppCreateResponse,
    IntegrationsGithubAppDeleteRequest,
    IntegrationsGithubAppDeleteResponse,
    IntegrationsGithubAppUpdateRequest,
    IntegrationsGithubAppUpdateResponse,
    IntegrationsGithubBranchesRequest,
    IntegrationsGithubBranchesResponse,
    IntegrationsGithubDetectRequest,
    IntegrationsGithubDetectResponse,
    IntegrationsGithubInstallFinishRequest,
    IntegrationsGithubInstallFinishResponse,
    IntegrationsGithubManifestFinishRequest,
    IntegrationsGithubManifestFinishResponse,
    IntegrationsGithubManifestStartRequest,
    IntegrationsGithubManifestStartResponse,
    IntegrationsGithubReposRequest,
    IntegrationsGithubReposResponse,
    IntegrationsGithubTokenCreateRequest,
    IntegrationsGithubTokenCreateResponse,
    IntegrationsGitlabAccountCreateRequest,
    IntegrationsGitlabAccountCreateResponse,
    IntegrationsGitlabAccountDeleteRequest,
    IntegrationsGitlabAccountDeleteResponse,
    IntegrationsGitlabAccountUpdateRequest,
    IntegrationsGitlabAccountUpdateResponse,
    IntegrationsPushResponse,
    IntegrationsPushSubscribeRequest,
    IntegrationsPushSubscribeResponse,
    IntegrationsPushTestRequest,
    IntegrationsPushTestResponse,
    IntegrationsPushUnsubscribeRequest,
    IntegrationsPushUnsubscribeResponse,
    IntegrationsWebhooksResponse,
    KubernetesCreateRequest,
    KubernetesCreateResponse,
    KubernetesListResponse,
    KubernetesProbeRequest,
    KubernetesProbeResponse,
    KubernetesRemoveRequest,
    KubernetesRemoveResponse,
    KubernetesUpdateRequest,
    KubernetesUpdateResponse,
    LogDrainsCreateRequest,
    LogDrainsCreateResponse,
    LogDrainsDeleteRequest,
    LogDrainsDeleteResponse,
    LogDrainsDeliveriesRequest,
    LogDrainsDeliveriesResponse,
    LogDrainsFlushRequest,
    LogDrainsFlushResponse,
    LogDrainsListResponse,
    LogDrainsStatusResponse,
    LogDrainsTestRequest,
    LogDrainsTestResponse,
    LogDrainsUpdateRequest,
    LogDrainsUpdateResponse,
    LogsExploreRequest,
    LogsExploreResponse,
    MaintenanceCreateRequest,
    MaintenanceCreateResponse,
    MaintenanceOverviewRequest,
    MaintenanceOverviewResponse,
    MeshDescribeRequest,
    MeshDescribeResponse,
    MeshLocalResponse,
    MeshLookupRequest,
    MeshLookupResponse,
    MeshPeersRequest,
    MeshPeersResponse,
    MeshTopologyStreamEvent,
    MeshTopologyStreamRequest,
    MeteringGetRequest,
    MeteringGetResponse,
    MeteringQuotaUpdateRequest,
    MeteringQuotaUpdateResponse,
    MetricsCatalogResponse,
    MetricsDashboardCreateRequest,
    MetricsDashboardCreateResponse,
    MetricsDashboardDeleteRequest,
    MetricsDashboardDeleteResponse,
    MetricsDashboardUpdateRequest,
    MetricsDashboardUpdateResponse,
    MetricsDashboardsResponse,
    MetricsSeriesRequest,
    MetricsSeriesResponse,
    MetricsStoreStatusResponse,
    MetricsTraceGetRequest,
    MetricsTraceGetResponse,
    MetricsTraceSearchRequest,
    MetricsTraceSearchResponse,
    MetricsTraceStatusResponse,
    NetworkAssignCertificateRequest,
    NetworkAssignCertificateResponse,
    NetworkCertificateAssignmentsResponse,
    NetworkCertificateAttemptsRequest,
    NetworkCertificateAttemptsResponse,
    NetworkCertificatesResponse,
    NetworkCheckCertificateReachabilityRequest,
    NetworkCheckCertificateReachabilityResponse,
    NetworkCheckHostnameRequest,
    NetworkCheckHostnameResponse,
    NetworkCheckLaneRequest,
    NetworkCheckLaneResponse,
    NetworkConnectDockerNetworkRequest,
    NetworkConnectDockerNetworkResponse,
    NetworkCreateDnsProviderRequest,
    NetworkCreateDnsProviderResponse,
    NetworkCreateDnsRecordRequest,
    NetworkCreateDnsRecordResponse,
    NetworkCreateDockerNetworkRequest,
    NetworkCreateDockerNetworkResponse,
    NetworkCreateSwarmDataRequest,
    NetworkCreateSwarmDataResponse,
    NetworkCreateTunnelRequest,
    NetworkCreateTunnelResponse,
    NetworkDisconnectDockerNetworkRequest,
    NetworkDisconnectDockerNetworkResponse,
    NetworkDnsProvidersResponse,
    NetworkDnsRecordCheckRequest,
    NetworkDnsRecordCheckResponse,
    NetworkDnsRecordsRequest,
    NetworkDnsRecordsResponse,
    NetworkDnsZonesRequest,
    NetworkDnsZonesResponse,
    NetworkDockerNetworksResponse,
    NetworkInspectDomainRequest,
    NetworkInspectDomainResponse,
    NetworkIssueCertificateRequest,
    NetworkIssueCertificateResponse,
    NetworkManagedCertificatesResponse,
    NetworkMountSwarmDataRequest,
    NetworkMountSwarmDataResponse,
    NetworkOverviewResponse,
    NetworkPausePublicLaneRequest,
    NetworkPausePublicLaneResponse,
    NetworkPrepareDomainRequest,
    NetworkPrepareDomainResponse,
    NetworkProbeReachabilityRequest,
    NetworkProbeReachabilityResponse,
    NetworkPublicIpResponse,
    NetworkReachabilityResponse,
    NetworkRefreshCertificatesRequest,
    NetworkRefreshCertificatesResponse,
    NetworkRemoveDnsProviderRequest,
    NetworkRemoveDnsProviderResponse,
    NetworkRemoveDnsRecordRequest,
    NetworkRemoveDnsRecordResponse,
    NetworkRemoveDockerNetworkRequest,
    NetworkRemoveDockerNetworkResponse,
    NetworkRemoveSwarmDataRequest,
    NetworkRemoveSwarmDataResponse,
    NetworkRemoveTunnelRequest,
    NetworkRemoveTunnelResponse,
    NetworkReplaceDnsTokenRequest,
    NetworkReplaceDnsTokenResponse,
    NetworkResumePublicLaneRequest,
    NetworkResumePublicLaneResponse,
    NetworkRevokeCertificateRequest,
    NetworkRevokeCertificateResponse,
    NetworkRotateSwarmDataRequest,
    NetworkRotateSwarmDataResponse,
    NetworkServePublicLaneRequest,
    NetworkServePublicLaneResponse,
    NetworkSetConsoleVisibilityRequest,
    NetworkSetConsoleVisibilityResponse,
    NetworkSetPrivateLaneRequest,
    NetworkSetPrivateLaneResponse,
    NetworkSetReachabilityConfigRequest,
    NetworkSetReachabilityConfigResponse,
    NetworkSwarmDataResponse,
    NetworkTeardownPublicLaneRequest,
    NetworkTeardownPublicLaneResponse,
    NetworkTlsSettingsResponse,
    NetworkTunnelDetailRequest,
    NetworkTunnelDetailResponse,
    NetworkTunnelsResponse,
    NetworkUnmountSwarmDataRequest,
    NetworkUnmountSwarmDataResponse,
    NetworkUpdateDnsProviderRequest,
    NetworkUpdateDnsProviderResponse,
    NetworkUpdateDnsRecordRequest,
    NetworkUpdateDnsRecordResponse,
    NetworkUpdateTlsSettingsRequest,
    NetworkUpdateTlsSettingsResponse,
    NetworkUploadCertificateRequest,
    NetworkUploadCertificateResponse,
    NetworkVerifyDnsProviderRequest,
    NetworkVerifyDnsProviderResponse,
    NotificationsAcknowledgeRequest,
    NotificationsAcknowledgeResponse,
    NotificationsAcksResponse,
    NotificationsDigestFlushRequest,
    NotificationsDigestFlushResponse,
    NotificationsDigestsResponse,
    NotificationsPreferencesResponse,
    NotificationsRouteCreateRequest,
    NotificationsRouteCreateResponse,
    NotificationsRouteDeleteRequest,
    NotificationsRouteDeleteResponse,
    NotificationsRouteUpdateRequest,
    NotificationsRouteUpdateResponse,
    NotificationsRoutesResponse,
    NotificationsUpdatePreferencesRequest,
    NotificationsUpdatePreferencesResponse,
    OnCallCreateOverrideRequest,
    OnCallCreateOverrideResponse,
    OnCallCreatePolicyRequest,
    OnCallCreatePolicyResponse,
    OnCallCreateScheduleRequest,
    OnCallCreateScheduleResponse,
    OnCallDeleteOverrideRequest,
    OnCallDeleteOverrideResponse,
    OnCallDeletePolicyRequest,
    OnCallDeletePolicyResponse,
    OnCallDeleteScheduleRequest,
    OnCallDeleteScheduleResponse,
    OnCallOverviewResponse,
    OnCallUpdatePolicyRequest,
    OnCallUpdatePolicyResponse,
    OnCallUpdateScheduleRequest,
    OnCallUpdateScheduleResponse,
    OnboardingDismissGuideRequest,
    OnboardingDismissGuideResponse,
    OnboardingRunGuidedStepRequest,
    OnboardingRunGuidedStepResponse,
    OnboardingRunHealthSweepRequest,
    OnboardingRunHealthSweepResponse,
    OnboardingStateResponse,
    OrganizationsContextResponse,
    OrganizationsCreateRequest,
    OrganizationsCreateResponse,
    OrganizationsEffectiveAccessRequest,
    OrganizationsEffectiveAccessResponse,
    OrganizationsInvitationAcceptRequest,
    OrganizationsInvitationAcceptResponse,
    OrganizationsInvitationCreateRequest,
    OrganizationsInvitationCreateResponse,
    OrganizationsInvitationDeclineRequest,
    OrganizationsInvitationDeclineResponse,
    OrganizationsInvitationPreviewRequest,
    OrganizationsInvitationPreviewResponse,
    OrganizationsInvitationResendRequest,
    OrganizationsInvitationResendResponse,
    OrganizationsInvitationRevokeRequest,
    OrganizationsInvitationRevokeResponse,
    OrganizationsInvitationsRequest,
    OrganizationsInvitationsResponse,
    OrganizationsListResponse,
    OrganizationsMemberRemoveRequest,
    OrganizationsMemberRemoveResponse,
    OrganizationsMemberSetRoleRequest,
    OrganizationsMemberSetRoleResponse,
    OrganizationsMembersRequest,
    OrganizationsMembersResponse,
    OrganizationsRemoveRequest,
    OrganizationsRemoveResponse,
    OrganizationsRoleBindingCreateRequest,
    OrganizationsRoleBindingCreateResponse,
    OrganizationsRoleBindingRemoveRequest,
    OrganizationsRoleBindingRemoveResponse,
    OrganizationsRoleBindingsRequest,
    OrganizationsRoleBindingsResponse,
    OrganizationsTransferOwnershipRequest,
    OrganizationsTransferOwnershipResponse,
    OrganizationsUpdateRequest,
    OrganizationsUpdateResponse,
    PlatformHealthResponse,
    PlatformSummaryResponse,
    PreviewsAccessRequest,
    PreviewsAccessResponse,
    PreviewsActionsRequest,
    PreviewsActionsResponse,
    PreviewsApprovalsRequest,
    PreviewsApprovalsResponse,
    PreviewsApproveRequest,
    PreviewsApproveResponse,
    PreviewsConnectionsBranchesRequest,
    PreviewsConnectionsBranchesResponse,
    PreviewsConnectionsCreateRequest,
    PreviewsConnectionsCreateResponse,
    PreviewsConnectionsGetRequest,
    PreviewsConnectionsGetResponse,
    PreviewsConnectionsListResponse,
    PreviewsConnectionsProbeRequest,
    PreviewsConnectionsProbeResponse,
    PreviewsConnectionsRegisterWebhookRequest,
    PreviewsConnectionsRegisterWebhookResponse,
    PreviewsConnectionsRemoveRequest,
    PreviewsConnectionsRemoveResponse,
    PreviewsConnectionsRepositoriesRequest,
    PreviewsConnectionsRepositoriesResponse,
    PreviewsConnectionsUpdateRequest,
    PreviewsConnectionsUpdateResponse,
    PreviewsDependencyBindingsRequest,
    PreviewsDependencyBindingsResponse,
    PreviewsExtendRequest,
    PreviewsExtendResponse,
    PreviewsGetRequest,
    PreviewsGetResponse,
    PreviewsListRequest,
    PreviewsListResponse,
    PreviewsProtectionBindingsRequest,
    PreviewsProtectionBindingsResponse,
    PreviewsRedeployRequest,
    PreviewsRedeployResponse,
    PreviewsRejectRequest,
    PreviewsRejectResponse,
    PreviewsRemoveDependencyBindingRequest,
    PreviewsRemoveDependencyBindingResponse,
    PreviewsRemoveProtectionBindingRequest,
    PreviewsRemoveProtectionBindingResponse,
    PreviewsRemoveRequest,
    PreviewsRemoveResponse,
    PreviewsRemoveSecretBindingRequest,
    PreviewsRemoveSecretBindingResponse,
    PreviewsRetryRequest,
    PreviewsRetryResponse,
    PreviewsSecretBindingsRequest,
    PreviewsSecretBindingsResponse,
    PreviewsTriggerRequest,
    PreviewsTriggerResponse,
    PreviewsUpsertDependencyBindingRequest,
    PreviewsUpsertDependencyBindingResponse,
    PreviewsUpsertProtectionBindingRequest,
    PreviewsUpsertProtectionBindingResponse,
    PreviewsUpsertSecretBindingRequest,
    PreviewsUpsertSecretBindingResponse,
    ProjectsAddDomainRequest,
    ProjectsAddDomainResponse,
    ProjectsArchiveRequest,
    ProjectsArchiveResponse,
    ProjectsCreateRequest,
    ProjectsCreateResponse,
    ProjectsGetRequest,
    ProjectsGetResponse,
    ProjectsInvitationsAcceptRequest,
    ProjectsInvitationsAcceptResponse,
    ProjectsInvitationsCreateRequest,
    ProjectsInvitationsCreateResponse,
    ProjectsInvitationsListRequest,
    ProjectsInvitationsListResponse,
    ProjectsInvitationsPreviewRequest,
    ProjectsInvitationsPreviewResponse,
    ProjectsInvitationsRevokeRequest,
    ProjectsInvitationsRevokeResponse,
    ProjectsListRequest,
    ProjectsListResponse,
    ProjectsMembersListRequest,
    ProjectsMembersListResponse,
    ProjectsOwnershipAcceptRequest,
    ProjectsOwnershipAcceptResponse,
    ProjectsOwnershipCancelRequest,
    ProjectsOwnershipCancelResponse,
    ProjectsOwnershipDeclineRequest,
    ProjectsOwnershipDeclineResponse,
    ProjectsOwnershipGetRequest,
    ProjectsOwnershipGetResponse,
    ProjectsOwnershipOfferRequest,
    ProjectsOwnershipOfferResponse,
    ProjectsOwnershipPreviewRequest,
    ProjectsOwnershipPreviewResponse,
    ProjectsRemoveDomainRequest,
    ProjectsRemoveDomainResponse,
    ProjectsResourceConfigReadRequest,
    ProjectsResourceConfigReadResponse,
    ProjectsResourceConfigUpdateRequest,
    ProjectsResourceConfigUpdateResponse,
    ProjectsRestoreRequest,
    ProjectsRestoreResponse,
    ProjectsTransferCloneRequest,
    ProjectsTransferCloneResponse,
    ProjectsTransferExportRequest,
    ProjectsTransferExportResponse,
    ProjectsTransferImportRequest,
    ProjectsTransferImportResponse,
    ProjectsTransferMoveGroupRequest,
    ProjectsTransferMoveGroupResponse,
    ProjectsTransferMoveServiceRequest,
    ProjectsTransferMoveServiceResponse,
    ProjectsTransferPreviewImportRequest,
    ProjectsTransferPreviewImportResponse,
    ProjectsVerifyDomainRequest,
    ProjectsVerifyDomainResponse,
    ProvisioningAccountValidationsRequest,
    ProvisioningAccountValidationsResponse,
    ProvisioningAdoptServerRequest,
    ProvisioningAdoptServerResponse,
    ProvisioningCreateAccountRequest,
    ProvisioningCreateAccountResponse,
    ProvisioningCreateServerRequest,
    ProvisioningCreateServerResponse,
    ProvisioningDeleteAccountRequest,
    ProvisioningDeleteAccountResponse,
    ProvisioningDestroyServerRequest,
    ProvisioningDestroyServerResponse,
    ProvisioningOptionsRequest,
    ProvisioningOptionsResponse,
    ProvisioningOverviewResponse,
    ProvisioningReconcileRequest,
    ProvisioningReconcileResponse,
    ProvisioningUpdateAccountRequest,
    ProvisioningUpdateAccountResponse,
    ProvisioningValidateAccountRequest,
    ProvisioningValidateAccountResponse,
    RegistriesCheckRequest,
    RegistriesCheckResponse,
    RegistriesCreateRequest,
    RegistriesCreateResponse,
    RegistriesDependantsRequest,
    RegistriesDependantsResponse,
    RegistriesEmbeddedDisableRequest,
    RegistriesEmbeddedDisableResponse,
    RegistriesEmbeddedEnableRequest,
    RegistriesEmbeddedEnableResponse,
    RegistriesEmbeddedRotateRequest,
    RegistriesEmbeddedRotateResponse,
    RegistriesEmbeddedStatusResponse,
    RegistriesEmbeddedTestRequest,
    RegistriesEmbeddedTestResponse,
    RegistriesListResponse,
    RegistriesManifestRequest,
    RegistriesManifestResponse,
    RegistriesRemoveRequest,
    RegistriesRemoveResponse,
    RegistriesRepositoriesRequest,
    RegistriesRepositoriesResponse,
    RegistriesTagsRequest,
    RegistriesTagsResponse,
    RegistriesUpdateRequest,
    RegistriesUpdateResponse,
    ReleasesActionCentreRequest,
    ReleasesActionCentreResponse,
    ReleasesApprovalsResponse,
    ReleasesApproveRequest,
    ReleasesApproveResponse,
    ReleasesBreakGlassRequest,
    ReleasesBreakGlassResponse,
    ReleasesCanaryRequest,
    ReleasesCanaryResponse,
    ReleasesCancelRequest,
    ReleasesCancelResponse,
    ReleasesCreateSetRequest,
    ReleasesCreateSetResponse,
    ReleasesDiagnoseRequest,
    ReleasesDiagnoseResponse,
    ReleasesDryRunRequest,
    ReleasesDryRunResponse,
    ReleasesGetRequest,
    ReleasesGetResponse,
    ReleasesGetSetRequest,
    ReleasesGetSetResponse,
    ReleasesInsightsCsvRequest,
    ReleasesInsightsCsvResponse,
    ReleasesInsightsRequest,
    ReleasesInsightsResponse,
    ReleasesListRequest,
    ReleasesListResponse,
    ReleasesListSetsRequest,
    ReleasesListSetsResponse,
    ReleasesLogStreamEvent,
    ReleasesLogStreamRequest,
    ReleasesLogsDownloadRequest,
    ReleasesLogsDownloadResponse,
    ReleasesLogsRequest,
    ReleasesLogsResponse,
    ReleasesPassportRequest,
    ReleasesPassportResponse,
    ReleasesPolicyReadRequest,
    ReleasesPolicyReadResponse,
    ReleasesPolicyWriteRequest,
    ReleasesPolicyWriteResponse,
    ReleasesPreviewDestroyRequest,
    ReleasesPreviewDestroyResponse,
    ReleasesPreviewExtendRequest,
    ReleasesPreviewExtendResponse,
    ReleasesPreviewsRequest,
    ReleasesPreviewsResponse,
    ReleasesProbeRequest,
    ReleasesProbeResponse,
    ReleasesPromoteRequest,
    ReleasesPromoteResponse,
    ReleasesQueueDeadLettersRequest,
    ReleasesQueueDeadLettersResponse,
    ReleasesQueueReplayDeadLetterRequest,
    ReleasesQueueReplayDeadLetterResponse,
    ReleasesQueueSnapshotRequest,
    ReleasesQueueSnapshotResponse,
    ReleasesQueueUpdateRetryPolicyRequest,
    ReleasesQueueUpdateRetryPolicyResponse,
    ReleasesRedeployPlanRequest,
    ReleasesRedeployPlanResponse,
    ReleasesRedeployRequest,
    ReleasesRedeployResponse,
    ReleasesRejectRequest,
    ReleasesRejectResponse,
    ReleasesReplayRequest,
    ReleasesReplayResponse,
    ReleasesRetryRequest,
    ReleasesRetryResponse,
    ReleasesRollbackFromManifestRequest,
    ReleasesRollbackFromManifestResponse,
    ReleasesRollbackRequest,
    ReleasesRollbackResponse,
    ReleasesRollbackSetRequest,
    ReleasesRollbackSetResponse,
    ReleasesScaleApplyRequest,
    ReleasesScaleApplyResponse,
    ReleasesScalePreviewRequest,
    ReleasesScalePreviewResponse,
    ReleasesTimelineCompareRequest,
    ReleasesTimelineCompareResponse,
    ReleasesTimelineRequest,
    ReleasesTimelineResponse,
    ReleasesTriggerRequest,
    ReleasesTriggerResponse,
    RequestsDetailRequest,
    RequestsDetailResponse,
    RequestsGetRequest,
    RequestsGetResponse,
    RequestsStreamEvent,
    RequestsStreamRequest,
    RunbooksApproveRequest,
    RunbooksApproveResponse,
    RunbooksCancelRequest,
    RunbooksCancelResponse,
    RunbooksCreateRequest,
    RunbooksCreateResponse,
    RunbooksDeleteRequest,
    RunbooksDeleteResponse,
    RunbooksGetRequest,
    RunbooksGetResponse,
    RunbooksGetRunRequest,
    RunbooksGetRunResponse,
    RunbooksListActionsRequest,
    RunbooksListActionsResponse,
    RunbooksListRequest,
    RunbooksListResponse,
    RunbooksListRunsRequest,
    RunbooksListRunsResponse,
    RunbooksRejectRequest,
    RunbooksRejectResponse,
    RunbooksReplaceActionsRequest,
    RunbooksReplaceActionsResponse,
    RunbooksTriggerRequest,
    RunbooksTriggerResponse,
    RunbooksUpdateRequest,
    RunbooksUpdateResponse,
    RuntimeAppCreateRequest,
    RuntimeAppCreateResponse,
    RuntimeAppDeleteRequest,
    RuntimeAppDeleteResponse,
    RuntimeAppGovernanceAuditCheckpointsCreateRequest,
    RuntimeAppGovernanceAuditCheckpointsCreateResponse,
    RuntimeAppGovernanceAuditCheckpointsListRequest,
    RuntimeAppGovernanceAuditCheckpointsListResponse,
    RuntimeAppGovernanceAuditExportRequest,
    RuntimeAppGovernanceAuditExportResponse,
    RuntimeAppGovernanceAuditRetentionApplyRequest,
    RuntimeAppGovernanceAuditRetentionApplyResponse,
    RuntimeAppGovernanceAuditRetentionPolicyGetRequest,
    RuntimeAppGovernanceAuditRetentionPolicyGetResponse,
    RuntimeAppGovernanceAuditRetentionPolicySetRequest,
    RuntimeAppGovernanceAuditRetentionPolicySetResponse,
    RuntimeAppGovernanceAuditRetentionStatsRequest,
    RuntimeAppGovernanceAuditRetentionStatsResponse,
    RuntimeAppGovernanceAuditVerifyRequest,
    RuntimeAppGovernanceAuditVerifyResponse,
    RuntimeAppGovernanceQuotaEffectiveRequest,
    RuntimeAppGovernanceQuotaEffectiveResponse,
    RuntimeAppGovernanceQuotaPoliciesCreateRequest,
    RuntimeAppGovernanceQuotaPoliciesCreateResponse,
    RuntimeAppGovernanceQuotaPoliciesDeleteRequest,
    RuntimeAppGovernanceQuotaPoliciesDeleteResponse,
    RuntimeAppGovernanceQuotaPoliciesGetRequest,
    RuntimeAppGovernanceQuotaPoliciesGetResponse,
    RuntimeAppGovernanceQuotaPoliciesListRequest,
    RuntimeAppGovernanceQuotaPoliciesListResponse,
    RuntimeAppGovernanceQuotaPoliciesUpdateRequest,
    RuntimeAppGovernanceQuotaPoliciesUpdateResponse,
    RuntimeAppHealthHistoryRequest,
    RuntimeAppHealthHistoryResponse,
    RuntimeAppListRequest,
    RuntimeAppListResponse,
    RuntimeAppPeerCreateRequest,
    RuntimeAppPeerCreateResponse,
    RuntimeAppPeerListRequest,
    RuntimeAppPeerListResponse,
    RuntimeAppPeerRevokeRequest,
    RuntimeAppPeerRevokeResponse,
    RuntimeAppUpdateRequest,
    RuntimeAppUpdateResponse,
    RuntimeAppUsageGetRequest,
    RuntimeAppUsageGetResponse,
    RuntimeAppWorkloadCredentialsInspectRequest,
    RuntimeAppWorkloadCredentialsInspectResponse,
    RuntimeAppWorkloadCredentialsListRequest,
    RuntimeAppWorkloadCredentialsListResponse,
    RuntimeAppWorkloadCredentialsRevokeRequest,
    RuntimeAppWorkloadCredentialsRevokeResponse,
    RuntimeAppWorkloadCredentialsRotateRequest,
    RuntimeAppWorkloadCredentialsRotateResponse,
    SavedViewsCreateRequest,
    SavedViewsCreateResponse,
    SavedViewsFavouriteCreateRequest,
    SavedViewsFavouriteCreateResponse,
    SavedViewsFavouriteListResponse,
    SavedViewsFavouriteRemoveRequest,
    SavedViewsFavouriteRemoveResponse,
    SavedViewsFavouriteToggleRequest,
    SavedViewsFavouriteToggleResponse,
    SavedViewsListRequest,
    SavedViewsListResponse,
    SavedViewsRecentListRequest,
    SavedViewsRecentListResponse,
    SavedViewsRecordRecentRequest,
    SavedViewsRecordRecentResponse,
    SavedViewsRemoveRecentRequest,
    SavedViewsRemoveRecentResponse,
    SavedViewsRemoveRequest,
    SavedViewsRemoveResponse,
    SavedViewsUpdateRequest,
    SavedViewsUpdateResponse,
    SearchGetRequest,
    SearchGetResponse,
    SecretRotationHealthResponse,
    SecretRotationLeasesRevealRequest,
    SecretRotationLeasesRevealResponse,
    SecretRotationPoliciesCreateRequest,
    SecretRotationPoliciesCreateResponse,
    SecretRotationPoliciesDeleteRequest,
    SecretRotationPoliciesDeleteResponse,
    SecretRotationPoliciesGetRequest,
    SecretRotationPoliciesGetResponse,
    SecretRotationPoliciesLeasesRequest,
    SecretRotationPoliciesLeasesResponse,
    SecretRotationPoliciesListRequest,
    SecretRotationPoliciesListResponse,
    SecretRotationPoliciesRotateNowRequest,
    SecretRotationPoliciesRotateNowResponse,
    SecretRotationPoliciesRunsRequest,
    SecretRotationPoliciesRunsResponse,
    SecretRotationPoliciesUpdateRequest,
    SecretRotationPoliciesUpdateResponse,
    SecretsProvidersDeleteRequest,
    SecretsProvidersDeleteResponse,
    SecretsProvidersGetRequest,
    SecretsProvidersGetResponse,
    SecretsProvidersKeysRequest,
    SecretsProvidersKeysResponse,
    SecretsProvidersListResponse,
    SecretsProvidersPlatformSecretsCreateRequest,
    SecretsProvidersPlatformSecretsCreateResponse,
    SecretsProvidersPlatformSecretsDeleteRequest,
    SecretsProvidersPlatformSecretsDeleteResponse,
    SecretsProvidersPlatformSecretsGetRequest,
    SecretsProvidersPlatformSecretsGetResponse,
    SecretsProvidersPlatformSecretsHistoryRequest,
    SecretsProvidersPlatformSecretsHistoryResponse,
    SecretsProvidersPlatformSecretsListRequest,
    SecretsProvidersPlatformSecretsListResponse,
    SecretsProvidersPlatformSecretsRevealRequest,
    SecretsProvidersPlatformSecretsRevealResponse,
    SecretsProvidersPlatformSecretsRotateRequest,
    SecretsProvidersPlatformSecretsRotateResponse,
    SecretsProvidersPlatformSecretsUpdateRequest,
    SecretsProvidersPlatformSecretsUpdateResponse,
    SecretsProvidersRotateRequest,
    SecretsProvidersRotateResponse,
    SecretsProvidersStatusRequest,
    SecretsProvidersStatusResponse,
    SecretsProvidersTestRequest,
    SecretsProvidersTestResponse,
    SecretsProvidersUpsertRequest,
    SecretsProvidersUpsertResponse,
    ServiceBuildCreateTriggerRequest,
    ServiceBuildCreateTriggerResponse,
    ServiceBuildDeleteTriggerRequest,
    ServiceBuildDeleteTriggerResponse,
    ServiceBuildOverviewRequest,
    ServiceBuildOverviewResponse,
    ServiceBuildRunsRequest,
    ServiceBuildRunsResponse,
    ServiceBuildSaveRequest,
    ServiceBuildSaveResponse,
    ServiceBuildTriggersRequest,
    ServiceBuildTriggersResponse,
    ServiceBuildUpdateTriggerRequest,
    ServiceBuildUpdateTriggerResponse,
    ServiceHealthComponentsRequest,
    ServiceHealthComponentsResponse,
    ServiceHealthHealthRequest,
    ServiceHealthHealthResponse,
    ServiceObservabilityLogsHistoryRequest,
    ServiceObservabilityLogsHistoryResponse,
    ServiceObservabilityLogsRequest,
    ServiceObservabilityLogsResponse,
    ServiceObservabilityLogsStreamEvent,
    ServiceObservabilityLogsStreamRequest,
    ServiceObservabilityMetricsHistoryRequest,
    ServiceObservabilityMetricsHistoryResponse,
    ServiceObservabilityMetricsRequest,
    ServiceObservabilityMetricsResponse,
    ServiceObservabilityMetricsStreamEvent,
    ServiceObservabilityMetricsStreamRequest,
    ServiceObservabilityTraceQueryRequest,
    ServiceObservabilityTraceQueryResponse,
    ServiceRuntimeApplyEnvironmentChangesRequest,
    ServiceRuntimeApplyEnvironmentChangesResponse,
    ServiceRuntimeBackupsRequest,
    ServiceRuntimeBackupsResponse,
    ServiceRuntimeCheckImageUpdateRequest,
    ServiceRuntimeCheckImageUpdateResponse,
    ServiceRuntimeCopyBackupRequest,
    ServiceRuntimeCopyBackupResponse,
    ServiceRuntimeCreateBackupRequest,
    ServiceRuntimeCreateBackupResponse,
    ServiceRuntimeDeleteBackupRequest,
    ServiceRuntimeDeleteBackupResponse,
    ServiceRuntimeDownloadBackupRequest,
    ServiceRuntimeDownloadBackupResponse,
    ServiceRuntimeDrillBackupRequest,
    ServiceRuntimeDrillBackupResponse,
    ServiceRuntimeImageUpdateRequest,
    ServiceRuntimeImageUpdateResponse,
    ServiceRuntimeOverviewRequest,
    ServiceRuntimeOverviewResponse,
    ServiceRuntimePlacementRequest,
    ServiceRuntimePlacementResponse,
    ServiceRuntimeRestartRequest,
    ServiceRuntimeRestartResponse,
    ServiceRuntimeRestoreBackupRequest,
    ServiceRuntimeRestoreBackupResponse,
    ServiceRuntimeSaveRequest,
    ServiceRuntimeSaveResponse,
    ServiceRuntimeScaleRequest,
    ServiceRuntimeScaleResponse,
    ServiceRuntimeSleepPreviewRequest,
    ServiceRuntimeSleepPreviewResponse,
    ServiceRuntimeVolumesRequest,
    ServiceRuntimeVolumesResponse,
    ServiceRuntimeWakePreviewRequest,
    ServiceRuntimeWakePreviewResponse,
    ServicesAddDependencyRequest,
    ServicesAddDependencyResponse,
    ServicesApplyManifestRequest,
    ServicesApplyManifestResponse,
    ServicesApplyVariablesImportRequest,
    ServicesApplyVariablesImportResponse,
    ServicesAttachDomainRequest,
    ServicesAttachDomainResponse,
    ServicesCatalogRequest,
    ServicesCatalogResponse,
    ServicesComposeReviewApplyRequest,
    ServicesComposeReviewApplyResponse,
    ServicesComposeReviewGetRequest,
    ServicesComposeReviewGetResponse,
    ServicesComposeReviewPlanRequest,
    ServicesComposeReviewPlanResponse,
    ServicesCreateDeployHookRequest,
    ServicesCreateDeployHookResponse,
    ServicesCreateRequest,
    ServicesCreateResponse,
    ServicesCreateVariableRequest,
    ServicesCreateVariableResponse,
    ServicesDeleteVariablesRequest,
    ServicesDeleteVariablesResponse,
    ServicesDependenciesRequest,
    ServicesDependenciesResponse,
    ServicesDependencyGraphRequest,
    ServicesDependencyGraphResponse,
    ServicesDeployHookRequest,
    ServicesDeployHookResponse,
    ServicesDetachDomainRequest,
    ServicesDetachDomainResponse,
    ServicesEnvironmentsRequest,
    ServicesEnvironmentsResponse,
    ServicesExplainSettingRequest,
    ServicesExplainSettingResponse,
    ServicesGetRequest,
    ServicesGetResponse,
    ServicesHistoryDriftRequest,
    ServicesHistoryDriftResponse,
    ServicesHistoryRevisionsRequest,
    ServicesHistoryRevisionsResponse,
    ServicesImportConfigApplyRequest,
    ServicesImportConfigApplyResponse,
    ServicesImportConfigLiveRequest,
    ServicesImportConfigLiveResponse,
    ServicesImportConfigPreviewRequest,
    ServicesImportConfigPreviewResponse,
    ServicesListRequest,
    ServicesListResponse,
    ServicesManifestRequest,
    ServicesManifestResponse,
    ServicesPatchSettingsRequest,
    ServicesPatchSettingsResponse,
    ServicesPreviewManifestRequest,
    ServicesPreviewManifestResponse,
    ServicesPreviewVariableDeleteRequest,
    ServicesPreviewVariableDeleteResponse,
    ServicesPreviewVariablesImportRequest,
    ServicesPreviewVariablesImportResponse,
    ServicesRemoveDependencyRequest,
    ServicesRemoveDependencyResponse,
    ServicesRemoveRequest,
    ServicesRemoveResponse,
    ServicesRemoveVariableRequest,
    ServicesRemoveVariableResponse,
    ServicesRestoreRevisionPreviewRequest,
    ServicesRestoreRevisionPreviewResponse,
    ServicesRestoreRevisionRequest,
    ServicesRestoreRevisionResponse,
    ServicesRevisionDiffRequest,
    ServicesRevisionDiffResponse,
    ServicesRevokeDeployHookRequest,
    ServicesRevokeDeployHookResponse,
    ServicesRotateVariableRequest,
    ServicesRotateVariableResponse,
    ServicesSchedulesCreateRequest,
    ServicesSchedulesCreateResponse,
    ServicesSchedulesListRequest,
    ServicesSchedulesListResponse,
    ServicesSchedulesPauseRequest,
    ServicesSchedulesPauseResponse,
    ServicesSchedulesRemoveRequest,
    ServicesSchedulesRemoveResponse,
    ServicesSchedulesResumeRequest,
    ServicesSchedulesResumeResponse,
    ServicesSchedulesRunLogsRequest,
    ServicesSchedulesRunLogsResponse,
    ServicesSchedulesRunNowRequest,
    ServicesSchedulesRunNowResponse,
    ServicesSchedulesRunRequest,
    ServicesSchedulesRunResponse,
    ServicesSchedulesRunsRequest,
    ServicesSchedulesRunsResponse,
    ServicesSchedulesUpdateRequest,
    ServicesSchedulesUpdateResponse,
    ServicesSchedulesValidateRequest,
    ServicesSchedulesValidateResponse,
    ServicesServicePortProcessesRequest,
    ServicesServicePortProcessesResponse,
    ServicesServicePortsRequest,
    ServicesServicePortsResponse,
    ServicesSettingsImpactRequest,
    ServicesSettingsImpactResponse,
    ServicesSettingsRequest,
    ServicesSettingsResponse,
    ServicesUpdateDependencyRequest,
    ServicesUpdateDependencyResponse,
    ServicesUpdateRequest,
    ServicesUpdateResponse,
    ServicesUpdateVariableRequest,
    ServicesUpdateVariableResponse,
    ServicesVariablesRequest,
    ServicesVariablesResponse,
    SettingsAccountDeleteRequest,
    SettingsAccountDeleteResponse,
    SettingsAccountExportResponse,
    SettingsAccountGetResponse,
    SettingsAppInstanceRevokeRequest,
    SettingsAppInstanceRevokeResponse,
    SettingsDatabaseTestRequest,
    SettingsDatabaseTestResponse,
    SettingsManagedWebOriginRequest,
    SettingsManagedWebOriginResponse,
    SettingsManagedWebRestartRequest,
    SettingsManagedWebRestartResponse,
    SettingsManagedWebToggleRequest,
    SettingsManagedWebToggleResponse,
    SettingsManagedWebTunnelDisableRequest,
    SettingsManagedWebTunnelDisableResponse,
    SettingsManagedWebTunnelEnableRequest,
    SettingsManagedWebTunnelEnableResponse,
    SettingsNodeConfigUpdateRequest,
    SettingsNodeConfigUpdateResponse,
    SettingsNodeGetResponse,
    SettingsSecretsGetResponse,
    SettingsSecretsRetireRequest,
    SettingsSecretsRetireResponse,
    SettingsSecretsRotateRequest,
    SettingsSecretsRotateResponse,
    SettingsSecretsStoredResponse,
    SettingsStepUpGetResponse,
    StatusPageChecksRequest,
    StatusPageChecksResponse,
    StatusPageConfirmSubscriptionRequest,
    StatusPageConfirmSubscriptionResponse,
    StatusPageGetRequest,
    StatusPageGetResponse,
    StatusPageIncidentCreateRequest,
    StatusPageIncidentCreateResponse,
    StatusPageIncidentUpdateCreateRequest,
    StatusPageIncidentUpdateCreateResponse,
    StatusPageIncidentsListRequest,
    StatusPageIncidentsListResponse,
    StatusPageInvalidateRequest,
    StatusPageInvalidateResponse,
    StatusPagePreviewRequest,
    StatusPagePreviewResponse,
    StatusPageRefreshChecksRequest,
    StatusPageRefreshChecksResponse,
    StatusPageSetCheckRequest,
    StatusPageSetCheckResponse,
    StatusPageSubscribeRequest,
    StatusPageSubscribeResponse,
    StatusPageUnsubscribeRequest,
    StatusPageUnsubscribeResponse,
    StatusPageValidateRequest,
    StatusPageValidateResponse,
    StorageBucketsCorsDeleteRequest,
    StorageBucketsCorsDeleteResponse,
    StorageBucketsCorsGetRequest,
    StorageBucketsCorsGetResponse,
    StorageBucketsCorsPutRequest,
    StorageBucketsCorsPutResponse,
    StorageBucketsCreateRequest,
    StorageBucketsCreateResponse,
    StorageBucketsDeleteRequest,
    StorageBucketsDeleteResponse,
    StorageBucketsGetRequest,
    StorageBucketsGetResponse,
    StorageBucketsHealthRequest,
    StorageBucketsHealthResponse,
    StorageBucketsLifecycleDeleteRequest,
    StorageBucketsLifecycleDeleteResponse,
    StorageBucketsLifecycleGetRequest,
    StorageBucketsLifecycleGetResponse,
    StorageBucketsLifecyclePutRequest,
    StorageBucketsLifecyclePutResponse,
    StorageBucketsListRequest,
    StorageBucketsListResponse,
    StorageBucketsMeasureAllRequest,
    StorageBucketsMeasureAllResponse,
    StorageBucketsMeasureRequest,
    StorageBucketsMeasureResponse,
    StorageBucketsPresignGetRequest,
    StorageBucketsPresignGetResponse,
    StorageBucketsPresignPutRequest,
    StorageBucketsPresignPutResponse,
    StorageBucketsUsageRequest,
    StorageBucketsUsageResponse,
    StorageCredentialsListRequest,
    StorageCredentialsListResponse,
    StorageCredentialsRevokeRequest,
    StorageCredentialsRevokeResponse,
    StorageCredentialsRotateRequest,
    StorageCredentialsRotateResponse,
    StoragePolicyDeleteRequest,
    StoragePolicyDeleteResponse,
    StoragePolicyGetRequest,
    StoragePolicyGetResponse,
    StoragePolicyPutRequest,
    StoragePolicyPutResponse,
    SystemInfoResponse,
    TemplateApplyVersionMigrationRequest,
    TemplateApplyVersionMigrationResponse,
    TemplateBrowseCatalogueRequest,
    TemplateBrowseCatalogueResponse,
    TemplateCatalogueRequest,
    TemplateCatalogueResponse,
    TemplateCreateRegistrySourceRequest,
    TemplateCreateRegistrySourceResponse,
    TemplateCreateRequest,
    TemplateCreateResponse,
    TemplateDeleteRegistrySourceRequest,
    TemplateDeleteRegistrySourceResponse,
    TemplateDeleteRequest,
    TemplateDeleteResponse,
    TemplateDetailRequest,
    TemplateDetailResponse,
    TemplateImportRegistryManifestRequest,
    TemplateImportRegistryManifestResponse,
    TemplateInstallRequest,
    TemplateInstallResponse,
    TemplateListRegistryEventsRequest,
    TemplateListRegistryEventsResponse,
    TemplateListRegistryManifestsResponse,
    TemplateListRegistrySourcesResponse,
    TemplateListRolloutsRequest,
    TemplateListRolloutsResponse,
    TemplatePreviewVersionMigrationRequest,
    TemplatePreviewVersionMigrationResponse,
    TemplatePublishRegistryManifestRequest,
    TemplatePublishRegistryManifestResponse,
    TemplateRolloutVersionRequest,
    TemplateRolloutVersionResponse,
    TemplateRunVerificationRequest,
    TemplateRunVerificationResponse,
    TemplateSyncRegistrySourceRequest,
    TemplateSyncRegistrySourceResponse,
    TemplateUpdateRegistrySourceRequest,
    TemplateUpdateRegistrySourceResponse,
    TemplateUpdateRequest,
    TemplateUpdateResponse,
    TemplateValidateParametersRequest,
    TemplateValidateParametersResponse,
    TemplateVerifyRegistrySignatureRequest,
    TemplateVerifyRegistrySignatureResponse,
    UpgradeApplyRequest,
    UpgradeApplyResponse,
    UpgradeBeginRequest,
    UpgradeBeginResponse,
    UpgradePlanRequest,
    UpgradePlanResponse,
    UpgradePreflightRequest,
    UpgradePreflightResponse,
    UpgradeRollbackRequest,
    UpgradeRollbackResponse,
    UpgradeRunsRequest,
    UpgradeRunsResponse,
    UpgradeStatusResponse,
    UpgradeUpdatesResponse,
    UploadsGetRequest,
    UploadsGetResponse,
    UsageGetRequest,
    UsageGetResponse,
    UsageReportDeleteRequest,
    UsageReportDeleteResponse,
    UsageReportFileRequest,
    UsageReportFileResponse,
    UsageReportGenerateRequest,
    UsageReportGenerateResponse,
    UsageScheduleCreateRequest,
    UsageScheduleCreateResponse,
    UsageScheduleDeleteRequest,
    UsageScheduleDeleteResponse,
    UsageScheduleUpdateRequest,
    UsageScheduleUpdateResponse,
    WebhooksCreateRequest,
    WebhooksCreateResponse,
    WebhooksDeleteRequest,
    WebhooksDeleteResponse,
    WebhooksDeliveriesRequest,
    WebhooksDeliveriesResponse,
    WebhooksDeliveryRequest,
    WebhooksDeliveryResponse,
    WebhooksListResponse,
    WebhooksRedeliverRequest,
    WebhooksRedeliverResponse,
    WebhooksRotateSecretRequest,
    WebhooksRotateSecretResponse,
    WebhooksTestRequest,
    WebhooksTestResponse,
    WebhooksUpdateRequest,
    WebhooksUpdateResponse,
    WorkloadIdentityCreateRequest,
    WorkloadIdentityCreateResponse,
    WorkloadIdentityExchangeRequest,
    WorkloadIdentityExchangeResponse,
    WorkloadIdentityListResponse,
    WorkloadIdentityRevokeRequest,
    WorkloadIdentityRevokeResponse,
    WorkloadIdentityUpdateRequest,
    WorkloadIdentityUpdateResponse,
} from './types'

/** Default per-call deadline for unary calls; streams are not deadline-bound. */
export const GENERATED_DEFAULT_TIMEOUT_MS = 30_000

/**
 * How the client authenticates. `apiKey` sends `Authorization: Bearer …` and,
 * for `dk_…` keys only, also `x-api-key` (the shared `authHeaders` rule).
 * `sessionCookie` passes a session cookie through and asks fetch to include
 * browser-held cookies. Exactly one kind is required.
 */
export type GeneratedDeployerAuth =
    | { readonly kind: 'apiKey'; readonly token: string }
    | { readonly kind: 'sessionCookie'; readonly cookie?: string }

export type GeneratedDeployerClientOptions = {
    /** Absolute http(s) URL of the API, optionally with a path prefix. */
    readonly baseUrl: string
    readonly auth: GeneratedDeployerAuth
    /** Custom fetch (tests, a proxy, an instrumented global fetch). */
    readonly fetch?: FetchLike
    /** Extra request headers. `accept`, `authorization`, `x-api-key` and `cookie` are owned by the client. */
    readonly headers?: Readonly<Record<string, string>>
    /** Unary-call deadline in milliseconds. `0` disables it. Default 30000. */
    readonly timeoutMs?: number
}

export type GeneratedCallOptions = {
    readonly signal?: AbortSignal | undefined
    /** Per-call deadline override in milliseconds; `0` disables it for this call. */
    readonly timeoutMs?: number | undefined
}

type GeneratedOperationSpec = {
    readonly method: string
    readonly pathTemplate: string
    readonly procedure: string
    readonly hasBody: boolean
}

type GeneratedInput = {
    readonly params?: Readonly<Record<string, unknown>> | undefined
    readonly query?: Readonly<Record<string, unknown>> | undefined
    readonly headers?: Readonly<Record<string, unknown>> | undefined
    readonly body?: unknown
}

type GeneratedRuntime = {
    readonly baseUrl: string
    readonly auth: GeneratedDeployerAuth
    readonly token: string | undefined
    readonly fetch: FetchLike
    readonly headers: Readonly<Record<string, string>>
    readonly timeoutMs: number
}

/**
 * The generated client. One method per OpenAPI operation, grouped by the
 * operationId namespace. This client never retries on its own: a replayed
 * POST is a duplicate write. Failures surface as the shared `DeployerError`
 * family, whose `retryable` flag tells the caller whether a retry is sane.
 */
export class GeneratedDeployerClient {
    /** The normalized base URL this client talks to (no trailing slash). */
    readonly baseUrl: string

    private readonly runtime: GeneratedRuntime

    readonly access: AccessNamespace
    readonly activity: ActivityNamespace
    readonly ai: AiNamespace
    readonly alerts: AlertsNamespace
    readonly audit: AuditNamespace
    readonly auth: AuthNamespace
    readonly backups: BackupsNamespace
    readonly billing: BillingNamespace
    readonly board: BoardNamespace
    readonly brief: BriefNamespace
    readonly builds: BuildsNamespace
    readonly buildServers: BuildServersNamespace
    readonly cdn: CdnNamespace
    readonly chatops: ChatopsNamespace
    readonly comments: CommentsNamespace
    readonly config: ConfigNamespace
    readonly containers: ContainersNamespace
    readonly databases: DatabasesNamespace
    readonly declarative: DeclarativeNamespace
    readonly devSessions: DevSessionsNamespace
    readonly diagnostics: DiagnosticsNamespace
    readonly dockerCleanup: DockerCleanupNamespace
    readonly edge: EdgeNamespace
    readonly email: EmailNamespace
    readonly environmentsClone: EnvironmentsCloneNamespace
    readonly environmentsDiff: EnvironmentsDiffNamespace
    readonly environmentsMatrix: EnvironmentsMatrixNamespace
    readonly environmentsPause: EnvironmentsPauseNamespace
    readonly flags: FlagsNamespace
    readonly fleet: FleetNamespace
    readonly groupAccess: GroupAccessNamespace
    readonly groups: GroupsNamespace
    readonly health: HealthNamespace
    readonly i18n: I18nNamespace
    readonly identitySso: IdentitySsoNamespace
    readonly inbox: InboxNamespace
    readonly ingress: IngressNamespace
    readonly integrations: IntegrationsNamespace
    readonly kubernetes: KubernetesNamespace
    readonly logDrains: LogDrainsNamespace
    readonly logs: LogsNamespace
    readonly maintenance: MaintenanceNamespace
    readonly mesh: MeshNamespace
    readonly metering: MeteringNamespace
    readonly metrics: MetricsNamespace
    readonly network: NetworkNamespace
    readonly notifications: NotificationsNamespace
    readonly onboarding: OnboardingNamespace
    readonly onCall: OnCallNamespace
    readonly organizations: OrganizationsNamespace
    readonly platform: PlatformNamespace
    readonly previews: PreviewsNamespace
    readonly projects: ProjectsNamespace
    readonly provisioning: ProvisioningNamespace
    readonly registries: RegistriesNamespace
    readonly releases: ReleasesNamespace
    readonly requests: RequestsNamespace
    readonly runbooks: RunbooksNamespace
    readonly runtimeApp: RuntimeAppNamespace
    readonly runtimeAppGovernance: RuntimeAppGovernanceNamespace
    readonly savedViews: SavedViewsNamespace
    readonly search: SearchNamespace
    readonly secretRotation: SecretRotationNamespace
    readonly secretsProviders: SecretsProvidersNamespace
    readonly serviceBuild: ServiceBuildNamespace
    readonly serviceHealth: ServiceHealthNamespace
    readonly serviceObservability: ServiceObservabilityNamespace
    readonly serviceRuntime: ServiceRuntimeNamespace
    readonly services: ServicesNamespace
    readonly settings: SettingsNamespace
    readonly statusPage: StatusPageNamespace
    readonly storage: StorageNamespace
    readonly storageBuckets: StorageBucketsNamespace
    readonly system: SystemNamespace
    readonly template: TemplateNamespace
    readonly upgrade: UpgradeNamespace
    readonly uploads: UploadsNamespace
    readonly usage: UsageNamespace
    readonly webhooks: WebhooksNamespace
    readonly workloadIdentity: WorkloadIdentityNamespace

    constructor(options: GeneratedDeployerClientOptions) {
        const base = normalizeBaseUrl(options.baseUrl)
        if (options.auth.kind === 'apiKey' && options.auth.token === '') {
            throw new TypeError(
                'GeneratedDeployerClient: auth token must not be empty.'
            )
        }
        const timeoutMs = options.timeoutMs ?? GENERATED_DEFAULT_TIMEOUT_MS
        if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
            throw new TypeError(
                'GeneratedDeployerClient: timeoutMs must be a non-negative number.'
            )
        }
        this.runtime = {
            baseUrl: base.baseUrl,
            auth: options.auth,
            token:
                options.auth.kind === 'apiKey' ? options.auth.token : undefined,
            fetch:
                options.fetch ??
                ((input, init) => globalThis.fetch(input, init)),
            headers: options.headers ?? {},
            timeoutMs,
        }
        this.baseUrl = base.baseUrl
        this.access = {
            audit: {
                list: (
                    input?: AccessAuditListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessAuditListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/audit',
                            procedure: 'access.audit.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                export: (
                    input?: AccessAuditExportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessAuditExportResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/audit/export',
                            procedure: 'access.audit.export',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            invitations: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<AccessInvitationsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/invitations',
                            procedure: 'access.invitations.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: AccessInvitationsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessInvitationsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/invitations',
                            procedure: 'access.invitations.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                accept: (
                    input: AccessInvitationsAcceptRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessInvitationsAcceptResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/invitations/accept',
                            procedure: 'access.invitations.accept',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                preview: (
                    input: AccessInvitationsPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessInvitationsPreviewResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/invitations/preview/{token}',
                            procedure: 'access.invitations.preview',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: AccessInvitationsRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessInvitationsRevokeResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/access/invitations/{id}',
                            procedure: 'access.invitations.revoke',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                resend: (
                    input: AccessInvitationsResendRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessInvitationsResendResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/invitations/{id}/resend',
                            procedure: 'access.invitations.resend',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            keys: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<AccessKeysListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/keys',
                            procedure: 'access.keys.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: AccessKeysCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessKeysCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/keys',
                            procedure: 'access.keys.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                rename: (
                    input: AccessKeysRenameRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessKeysRenameResponse>(
                        {
                            method: 'PUT',
                            pathTemplate: '/access/keys/{id}',
                            procedure: 'access.keys.rename',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: AccessKeysRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessKeysRevokeResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/access/keys/{id}',
                            procedure: 'access.keys.revoke',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                rotate: (
                    input: AccessKeysRotateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessKeysRotateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/keys/{id}/rotate',
                            procedure: 'access.keys.rotate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            review: {
                list: (
                    input?: AccessReviewListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/review',
                            procedure: 'access.review.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: AccessReviewCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/review',
                            procedure: 'access.review.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: AccessReviewGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/review/{id}',
                            procedure: 'access.review.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                cancel: (
                    input: AccessReviewCancelRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewCancelResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/review/{id}/cancel',
                            procedure: 'access.review.cancel',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                complete: (
                    input: AccessReviewCompleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewCompleteResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/review/{id}/complete',
                            procedure: 'access.review.complete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                export: (
                    input: AccessReviewExportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewExportResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/review/{id}/export',
                            procedure: 'access.review.export',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                decide: (
                    input: AccessReviewDecideRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewDecideResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/access/review/{id}/items/{itemId}/decision',
                            procedure: 'access.review.decide',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remind: (
                    input: AccessReviewRemindRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewRemindResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/review/{id}/remind',
                            procedure: 'access.review.remind',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                reminders: (
                    input: AccessReviewRemindersRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewRemindersResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/review/{id}/reminders',
                            procedure: 'access.review.reminders',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                retry: (
                    input: AccessReviewRetryRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewRetryResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/review/{id}/retry',
                            procedure: 'access.review.retry',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                start: (
                    input: AccessReviewStartRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessReviewStartResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/review/{id}/start',
                            procedure: 'access.review.start',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                reviewers: (options?: GeneratedCallOptions) =>
                    this.request<AccessReviewReviewersResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/reviewers',
                            procedure: 'access.review.reviewers',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
            },
            roles: {
                templates: (
                    input?: AccessRolesTemplatesRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesTemplatesResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/role-templates',
                            procedure: 'access.roles.templates',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                templateDiff: (
                    input: AccessRolesTemplateDiffRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesTemplateDiffResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/role-templates/{slug}/diff',
                            procedure: 'access.roles.templateDiff',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                list: (options?: GeneratedCallOptions) =>
                    this.request<AccessRolesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/roles',
                            procedure: 'access.roles.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: AccessRolesCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/roles',
                            procedure: 'access.roles.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                assignments: (
                    input?: AccessRolesAssignmentsRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesAssignmentsResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/roles/assignments',
                            procedure: 'access.roles.assignments',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                assign: (
                    input: AccessRolesAssignRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesAssignResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/roles/assignments',
                            procedure: 'access.roles.assign',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                unassign: (
                    input: AccessRolesUnassignRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesUnassignResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/access/roles/assignments/{id}',
                            procedure: 'access.roles.unassign',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                effective: (
                    input: AccessRolesEffectiveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesEffectiveResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/roles/effective',
                            procedure: 'access.roles.effective',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                scopeOptions: (options?: GeneratedCallOptions) =>
                    this.request<AccessRolesScopeOptionsResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/roles/scope-options',
                            procedure: 'access.roles.scopeOptions',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                delete: (
                    input: AccessRolesDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/access/roles/{id}',
                            procedure: 'access.roles.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: AccessRolesUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessRolesUpdateResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate: '/access/roles/{id}',
                            procedure: 'access.roles.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            users: {
                list: (
                    input?: AccessUsersListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/users',
                            procedure: 'access.users.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                get: (
                    input: AccessUsersGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/access/users/{id}',
                            procedure: 'access.users.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: AccessUsersDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/access/users/{id}',
                            procedure: 'access.users.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                setPassword: (
                    input: AccessUsersSetPasswordRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersSetPasswordResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/users/{id}/password',
                            procedure: 'access.users.setPassword',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                setRole: (
                    input: AccessUsersSetRoleRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersSetRoleResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/users/{id}/role',
                            procedure: 'access.users.setRole',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                revokeAllSessions: (
                    input: AccessUsersRevokeAllSessionsRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersRevokeAllSessionsResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/access/users/{id}/sessions/revoke-all',
                            procedure: 'access.users.revokeAllSessions',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                revokeSession: (
                    input: AccessUsersRevokeSessionRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersRevokeSessionResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/access/users/{id}/sessions/{sessionId}',
                            procedure: 'access.users.revokeSession',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                setSuspension: (
                    input: AccessUsersSetSuspensionRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AccessUsersSetSuspensionResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/access/users/{id}/suspension',
                            procedure: 'access.users.setSuspension',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            overview: (options?: GeneratedCallOptions) =>
                this.request<AccessOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/access',
                        procedure: 'access.overview',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            decisionLog: (
                input?: AccessDecisionLogRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AccessDecisionLogResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/access/decision-log',
                        procedure: 'access.decisionLog',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            effective: (
                input: AccessEffectiveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AccessEffectiveResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/access/effective',
                        procedure: 'access.effective',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            simulate: (
                input: AccessSimulateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AccessSimulateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/access/simulate',
                        procedure: 'access.simulate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.activity = {
            watches: {
                list: (
                    input?: ActivityWatchesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ActivityWatchesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/watches',
                            procedure: 'activity.watches.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                watch: (
                    input: ActivityWatchesWatchRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ActivityWatchesWatchResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/watches',
                            procedure: 'activity.watches.watch',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                unwatch: (
                    input: ActivityWatchesUnwatchRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ActivityWatchesUnwatchResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/watches/unwatch',
                            procedure: 'activity.watches.unwatch',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input: ActivityListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ActivityListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/activity',
                        procedure: 'activity.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.ai = {
            control: (options?: GeneratedCallOptions) =>
                this.request<AiControlResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ai/control',
                        procedure: 'ai.control',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            controlSet: (
                input: AiControlSetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AiControlSetResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ai/control',
                        procedure: 'ai.controlSet',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            status: (options?: GeneratedCallOptions) =>
                this.request<AiStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ai/status',
                        procedure: 'ai.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            suggest: (
                input: AiSuggestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AiSuggestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ai/suggest',
                        procedure: 'ai.suggest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            suggestions: (
                input?: AiSuggestionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AiSuggestionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ai/suggestions',
                        procedure: 'ai.suggestions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            suggestion: (
                input: AiSuggestionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AiSuggestionResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ai/suggestions/{suggestionId}',
                        procedure: 'ai.suggestion',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            usage: (input?: AiUsageRequest, options?: GeneratedCallOptions) =>
                this.request<AiUsageResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ai/usage',
                        procedure: 'ai.usage',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.alerts = {
            maintenance: (options?: GeneratedCallOptions) =>
                this.request<AlertsMaintenanceResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/alerts/maintenance',
                        procedure: 'alerts.maintenance',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createMaintenance: (
                input: AlertsCreateMaintenanceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsCreateMaintenanceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/alerts/maintenance',
                        procedure: 'alerts.createMaintenance',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteMaintenance: (
                input: AlertsDeleteMaintenanceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsDeleteMaintenanceResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/alerts/maintenance/{id}',
                        procedure: 'alerts.deleteMaintenance',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateMaintenance: (
                input: AlertsUpdateMaintenanceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsUpdateMaintenanceResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/alerts/maintenance/{id}',
                        procedure: 'alerts.updateMaintenance',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rules: (options?: GeneratedCallOptions) =>
                this.request<AlertsRulesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/alerts/rules',
                        procedure: 'alerts.rules',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createRule: (
                input: AlertsCreateRuleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsCreateRuleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/alerts/rules',
                        procedure: 'alerts.createRule',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dryRunRule: (
                input: AlertsDryRunRuleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsDryRunRuleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/alerts/rules/dry-run',
                        procedure: 'alerts.dryRunRule',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            ruleHistory: (
                input?: AlertsRuleHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsRuleHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/alerts/rules/history',
                        procedure: 'alerts.ruleHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            deleteRule: (
                input: AlertsDeleteRuleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsDeleteRuleResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/alerts/rules/{id}',
                        procedure: 'alerts.deleteRule',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateRule: (
                input: AlertsUpdateRuleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsUpdateRuleResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/alerts/rules/{id}',
                        procedure: 'alerts.updateRule',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            createSilence: (
                input: AlertsCreateSilenceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsCreateSilenceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/alerts/silences',
                        procedure: 'alerts.createSilence',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteSilence: (
                input: AlertsDeleteSilenceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsDeleteSilenceResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/alerts/silences/{id}',
                        procedure: 'alerts.deleteSilence',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateSilence: (
                input: AlertsUpdateSilenceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AlertsUpdateSilenceResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/alerts/silences/{id}',
                        procedure: 'alerts.updateSilence',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.audit = {
            dsar: {
                list: (
                    input?: AuditDsarListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditDsarListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/audit/dsar',
                            procedure: 'audit.dsar.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                erasure: (
                    input: AuditDsarErasureRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditDsarErasureResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/audit/dsar/erasure',
                            procedure: 'audit.dsar.erasure',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                export: (
                    input: AuditDsarExportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditDsarExportResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/audit/dsar/export',
                            procedure: 'audit.dsar.export',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: AuditDsarGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditDsarGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/audit/dsar/{id}',
                            procedure: 'audit.dsar.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            evidence: {
                list: (
                    input?: AuditEvidenceListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditEvidenceListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/audit/evidence',
                            procedure: 'audit.evidence.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                generate: (
                    input: AuditEvidenceGenerateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditEvidenceGenerateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/audit/evidence',
                            procedure: 'audit.evidence.generate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: AuditEvidenceGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditEvidenceGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/audit/evidence/{id}',
                            procedure: 'audit.evidence.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                verify: (
                    input: AuditEvidenceVerifyRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<AuditEvidenceVerifyResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/audit/evidence/{id}/verify',
                            procedure: 'audit.evidence.verify',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            list: (input?: AuditListRequest, options?: GeneratedCallOptions) =>
                this.request<AuditListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/audit',
                        procedure: 'audit.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            export: (
                input?: AuditExportRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditExportResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/audit/export',
                        procedure: 'audit.export',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            holds: (
                input?: AuditHoldsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditHoldsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/audit/holds',
                        procedure: 'audit.holds',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            holdCreate: (
                input: AuditHoldCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditHoldCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/holds',
                        procedure: 'audit.holdCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            holdApprove: (
                input: AuditHoldApproveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditHoldApproveResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/holds/{id}/approve',
                        procedure: 'audit.holdApprove',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            holdReject: (
                input: AuditHoldRejectRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditHoldRejectResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/holds/{id}/reject',
                        procedure: 'audit.holdReject',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            holdRelease: (
                input: AuditHoldReleaseRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditHoldReleaseResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/holds/{id}/release',
                        procedure: 'audit.holdRelease',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            prune: (input: AuditPruneRequest, options?: GeneratedCallOptions) =>
                this.request<AuditPruneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/prune',
                        procedure: 'audit.prune',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            retention: (options?: GeneratedCallOptions) =>
                this.request<AuditRetentionResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/audit/retention',
                        procedure: 'audit.retention',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            retentionUpdate: (
                input: AuditRetentionUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditRetentionUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/audit/retention',
                        procedure: 'audit.retentionUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            retentionEnforce: (
                input: AuditRetentionEnforceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditRetentionEnforceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/retention/enforce',
                        procedure: 'audit.retentionEnforce',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            retentionEnforceAll: (
                input: AuditRetentionEnforceAllRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditRetentionEnforceAllResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/audit/retention/enforce-all',
                        procedure: 'audit.retentionEnforceAll',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            retentionPolicies: (options?: GeneratedCallOptions) =>
                this.request<AuditRetentionPoliciesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/audit/retention/policies',
                        procedure: 'audit.retentionPolicies',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            verify: (
                input?: AuditVerifyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuditVerifyResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/audit/verify',
                        procedure: 'audit.verify',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.auth = {
            forgotPassword: (
                input: AuthForgotPasswordRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuthForgotPasswordResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/auth/forgot-password',
                        procedure: 'auth.forgotPassword',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            recoveryStatus: (options?: GeneratedCallOptions) =>
                this.request<AuthRecoveryStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/auth/recovery/status',
                        procedure: 'auth.recoveryStatus',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            resetPassword: (
                input: AuthResetPasswordRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<AuthResetPasswordResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/auth/reset-password',
                        procedure: 'auth.resetPassword',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            session: (options?: GeneratedCallOptions) =>
                this.request<AuthSessionResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/auth/session',
                        procedure: 'auth.session',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.backups = {
            list: (options?: GeneratedCallOptions) =>
                this.request<BackupsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/backups/',
                        procedure: 'backups.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: BackupsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/backups/',
                        procedure: 'backups.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            runs: (
                input?: BackupsRunsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsRunsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/backups/runs',
                        procedure: 'backups.runs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            schedule: (options?: GeneratedCallOptions) =>
                this.request<BackupsScheduleResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/backups/schedule',
                        procedure: 'backups.schedule',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updateSchedule: (
                input: BackupsUpdateScheduleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsUpdateScheduleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/backups/schedule',
                        procedure: 'backups.updateSchedule',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            delete: (
                input: BackupsDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/backups/{backupId}',
                        procedure: 'backups.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            copy: (input: BackupsCopyRequest, options?: GeneratedCallOptions) =>
                this.request<BackupsCopyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/backups/{backupId}/copy',
                        procedure: 'backups.copy',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            download: (
                input: BackupsDownloadRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsDownloadResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/backups/{backupId}/download',
                        procedure: 'backups.download',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            drill: (
                input: BackupsDrillRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsDrillResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/backups/{backupId}/drill',
                        procedure: 'backups.drill',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restore: (
                input: BackupsRestoreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BackupsRestoreResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/backups/{backupId}/restore',
                        procedure: 'backups.restore',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.billing = {
            accounts: {
                get: (options?: GeneratedCallOptions) =>
                    this.request<BillingAccountsGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/account',
                            procedure: 'billing.accounts.get',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: BillingAccountsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingAccountsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/account/create',
                            procedure: 'billing.accounts.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                paymentMethods: (options?: GeneratedCallOptions) =>
                    this.request<BillingAccountsPaymentMethodsResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/account/payment-methods',
                            procedure: 'billing.accounts.paymentMethods',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                update: (
                    input: BillingAccountsUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingAccountsUpdateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/account/update',
                            procedure: 'billing.accounts.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            budgets: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<BillingBudgetsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/budgets',
                            procedure: 'billing.budgets.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                alerts: (
                    input?: BillingBudgetsAlertsRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingBudgetsAlertsResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/budgets/alerts',
                            procedure: 'billing.budgets.alerts',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: BillingBudgetsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingBudgetsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/budgets/create',
                            procedure: 'billing.budgets.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                evaluate: (
                    input: BillingBudgetsEvaluateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingBudgetsEvaluateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/budgets/evaluate',
                            procedure: 'billing.budgets.evaluate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: BillingBudgetsRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingBudgetsRemoveResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/budgets/remove',
                            procedure: 'billing.budgets.remove',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                status: (
                    input?: BillingBudgetsStatusRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingBudgetsStatusResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/budgets/status',
                            procedure: 'billing.budgets.status',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: BillingBudgetsUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingBudgetsUpdateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/budgets/update',
                            procedure: 'billing.budgets.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            checkout: {
                create: (
                    input: BillingCheckoutCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCheckoutCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/checkout/create',
                            procedure: 'billing.checkout.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: BillingCheckoutGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCheckoutGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/checkout/get',
                            procedure: 'billing.checkout.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            costCentres: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<BillingCostCentresListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/cost-centres',
                            procedure: 'billing.costCentres.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                assign: (
                    input: BillingCostCentresAssignRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCostCentresAssignResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/cost-centres/assign',
                            procedure: 'billing.costCentres.assign',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                create: (
                    input: BillingCostCentresCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCostCentresCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/cost-centres/create',
                            procedure: 'billing.costCentres.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: BillingCostCentresRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCostCentresRemoveResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/cost-centres/remove',
                            procedure: 'billing.costCentres.remove',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                unassign: (
                    input: BillingCostCentresUnassignRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCostCentresUnassignResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/cost-centres/unassign',
                            procedure: 'billing.costCentres.unassign',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                update: (
                    input: BillingCostCentresUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingCostCentresUpdateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/cost-centres/update',
                            procedure: 'billing.costCentres.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            invoices: {
                list: (
                    input?: BillingInvoicesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/invoices',
                            procedure: 'billing.invoices.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                createDraft: (
                    input: BillingInvoicesCreateDraftRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesCreateDraftResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/create-draft',
                            procedure: 'billing.invoices.createDraft',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                exportCsv: (
                    input: BillingInvoicesExportCsvRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesExportCsvResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/export',
                            procedure: 'billing.invoices.exportCsv',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: BillingInvoicesGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/invoices/get',
                            procedure: 'billing.invoices.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                issue: (
                    input: BillingInvoicesIssueRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesIssueResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/issue',
                            procedure: 'billing.invoices.issue',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                markPaid: (
                    input: BillingInvoicesMarkPaidRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesMarkPaidResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/mark-paid',
                            procedure: 'billing.invoices.markPaid',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                markUncollectible: (
                    input: BillingInvoicesMarkUncollectibleRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesMarkUncollectibleResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/billing/invoices/mark-uncollectible',
                            procedure: 'billing.invoices.markUncollectible',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                pdf: (
                    input: BillingInvoicesPdfRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesPdfResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/pdf',
                            procedure: 'billing.invoices.pdf',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                pdfArtifact: (
                    input: BillingInvoicesPdfArtifactRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesPdfArtifactResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/invoices/pdf-artifact',
                            procedure: 'billing.invoices.pdfArtifact',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                preview: (
                    input: BillingInvoicesPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesPreviewResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/invoices/preview',
                            procedure: 'billing.invoices.preview',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                reconciliation: (
                    input: BillingInvoicesReconciliationRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesReconciliationResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/invoices/reconciliation',
                            procedure: 'billing.invoices.reconciliation',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                retry: (
                    input: BillingInvoicesRetryRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesRetryResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/retry',
                            procedure: 'billing.invoices.retry',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                void: (
                    input: BillingInvoicesVoidRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingInvoicesVoidResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/invoices/void',
                            procedure: 'billing.invoices.void',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            meta: {
                get: (options?: GeneratedCallOptions) =>
                    this.request<BillingMetaGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/meta',
                            procedure: 'billing.meta.get',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
            },
            plans: {
                applyChange: (
                    input: BillingPlansApplyChangeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPlansApplyChangeResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/plans/apply-change',
                            procedure: 'billing.plans.applyChange',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                changeHistory: (
                    input?: BillingPlansChangeHistoryRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPlansChangeHistoryResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/plans/change-history',
                            procedure: 'billing.plans.changeHistory',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                previewChange: (
                    input: BillingPlansPreviewChangeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPlansPreviewChangeResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/plans/preview-change',
                            procedure: 'billing.plans.previewChange',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                setPrice: (
                    input: BillingPlansSetPriceRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPlansSetPriceResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/plans/price',
                            procedure: 'billing.plans.setPrice',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            priceSheets: {
                list: (
                    input?: BillingPriceSheetsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPriceSheetsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/price-sheets',
                            procedure: 'billing.priceSheets.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                activate: (
                    input: BillingPriceSheetsActivateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPriceSheetsActivateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/price-sheets/activate',
                            procedure: 'billing.priceSheets.activate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                archive: (
                    input: BillingPriceSheetsArchiveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPriceSheetsArchiveResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/price-sheets/archive',
                            procedure: 'billing.priceSheets.archive',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                create: (
                    input: BillingPriceSheetsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPriceSheetsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/price-sheets/create',
                            procedure: 'billing.priceSheets.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                update: (
                    input: BillingPriceSheetsUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingPriceSheetsUpdateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/price-sheets/update',
                            procedure: 'billing.priceSheets.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            showback: {
                report: (
                    input?: BillingShowbackReportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingShowbackReportResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/showback',
                            procedure: 'billing.showback.report',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                exportCsv: (
                    input: BillingShowbackExportCsvRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingShowbackExportCsvResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/showback/export',
                            procedure: 'billing.showback.exportCsv',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            subscriptions: {
                get: (options?: GeneratedCallOptions) =>
                    this.request<BillingSubscriptionsGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/billing/subscription',
                            procedure: 'billing.subscriptions.get',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                cancel: (
                    input: BillingSubscriptionsCancelRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingSubscriptionsCancelResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/subscription/cancel',
                            procedure: 'billing.subscriptions.cancel',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                changePlan: (
                    input: BillingSubscriptionsChangePlanRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingSubscriptionsChangePlanResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/subscription/change-plan',
                            procedure: 'billing.subscriptions.changePlan',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                resume: (
                    input: BillingSubscriptionsResumeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<BillingSubscriptionsResumeResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/billing/subscription/resume',
                            procedure: 'billing.subscriptions.resume',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
        }
        this.board = {
            get: (options?: GeneratedCallOptions) =>
                this.request<BoardGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/board',
                        procedure: 'board.get',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.brief = {
            get: (options?: GeneratedCallOptions) =>
                this.request<BriefGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/brief',
                        procedure: 'brief.get',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            ack: (input: BriefAckRequest, options?: GeneratedCallOptions) =>
                this.request<BriefAckResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/brief/ack',
                        procedure: 'brief.ack',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.builds = {
            artifacts: (
                input?: BuildsArtifactsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsArtifactsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/artifacts',
                        procedure: 'builds.artifacts',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            artifact: (
                input: BuildsArtifactRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsArtifactResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/artifacts/{id}',
                        procedure: 'builds.artifact',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            attempts: (
                input?: BuildsAttemptsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsAttemptsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/attempts',
                        procedure: 'builds.attempts',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            attempt: (
                input: BuildsAttemptRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsAttemptResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/attempts/{id}',
                        procedure: 'builds.attempt',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            logs: (input: BuildsLogsRequest, options?: GeneratedCallOptions) =>
                this.request<BuildsLogsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/attempts/{id}/logs',
                        procedure: 'builds.logs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            logStream: (
                input: BuildsLogStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<BuildsLogStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/attempts/{id}/logs/stream',
                        procedure: 'builds.logStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            capabilities: (options?: GeneratedCallOptions) =>
                this.request<BuildsCapabilitiesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/capabilities',
                        procedure: 'builds.capabilities',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            registryCredentials: (
                input: BuildsRegistryCredentialsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsRegistryCredentialsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/registry/credentials',
                        procedure: 'builds.registryCredentials',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            saveRegistryCredential: (
                input: BuildsSaveRegistryCredentialRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsSaveRegistryCredentialResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/builds/registry/credentials',
                        procedure: 'builds.saveRegistryCredential',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeRegistryCredential: (
                input: BuildsRemoveRegistryCredentialRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsRemoveRegistryCredentialResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/builds/registry/credentials/{id}',
                        procedure: 'builds.removeRegistryCredential',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            registryGc: (
                input: BuildsRegistryGcRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsRegistryGcResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/builds/registry/gc',
                        procedure: 'builds.registryGc',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            registryImage: (
                input: BuildsRegistryImageRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsRegistryImageResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/registry/image',
                        procedure: 'builds.registryImage',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            registryImages: (
                input: BuildsRegistryImagesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsRegistryImagesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/registry/images',
                        procedure: 'builds.registryImages',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            deleteRegistryTag: (
                input: BuildsDeleteRegistryTagRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsDeleteRegistryTagResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/builds/registry/tags',
                        procedure: 'builds.deleteRegistryTag',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            vulnerabilities: (
                input: BuildsVulnerabilitiesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildsVulnerabilitiesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/builds/registry/vulnerabilities',
                        procedure: 'builds.vulnerabilities',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.buildServers = {
            get: (options?: GeneratedCallOptions) =>
                this.request<BuildServersGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/build-servers/',
                        procedure: 'buildServers.get',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            update: (
                input: BuildServersUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildServersUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/build-servers/',
                        procedure: 'buildServers.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            status: (options?: GeneratedCallOptions) =>
                this.request<BuildServersStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/build-servers/status',
                        procedure: 'buildServers.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            test: (
                input: BuildServersTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<BuildServersTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/build-servers/test',
                        procedure: 'buildServers.test',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.cdn = {
            list: (input?: CdnListRequest, options?: GeneratedCallOptions) =>
                this.request<CdnListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cdn/configurations',
                        procedure: 'cdn.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (input: CdnCreateRequest, options?: GeneratedCallOptions) =>
                this.request<CdnCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/cdn/configurations',
                        procedure: 'cdn.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: CdnGetRequest, options?: GeneratedCallOptions) =>
                this.request<CdnGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cdn/configurations/{id}',
                        procedure: 'cdn.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (input: CdnDeleteRequest, options?: GeneratedCallOptions) =>
                this.request<CdnDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/cdn/configurations/{id}',
                        procedure: 'cdn.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (input: CdnUpdateRequest, options?: GeneratedCallOptions) =>
                this.request<CdnUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/cdn/configurations/{id}',
                        procedure: 'cdn.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            purge: (input: CdnPurgeRequest, options?: GeneratedCallOptions) =>
                this.request<CdnPurgeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/cdn/configurations/{id}/purge',
                        procedure: 'cdn.purge',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            purges: (input: CdnPurgesRequest, options?: GeneratedCallOptions) =>
                this.request<CdnPurgesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cdn/configurations/{id}/purges',
                        procedure: 'cdn.purges',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            status: (options?: GeneratedCallOptions) =>
                this.request<CdnStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cdn/status',
                        procedure: 'cdn.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.chatops = {
            connectionsList: (options?: GeneratedCallOptions) =>
                this.request<ChatopsConnectionsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/chatops/connections',
                        procedure: 'chatops.connectionsList',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            connectionCreate: (
                input: ChatopsConnectionCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ChatopsConnectionCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/chatops/connections',
                        procedure: 'chatops.connectionCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            connectionUpdate: (
                input: ChatopsConnectionUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ChatopsConnectionUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/chatops/connections/{id}',
                        procedure: 'chatops.connectionUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            connectionDisable: (
                input: ChatopsConnectionDisableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ChatopsConnectionDisableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/chatops/connections/{id}/disable',
                        procedure: 'chatops.connectionDisable',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            invocationsList: (
                input?: ChatopsInvocationsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ChatopsInvocationsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/chatops/invocations',
                        procedure: 'chatops.invocationsList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.comments = {
            list: (
                input: CommentsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<CommentsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/comments',
                        procedure: 'comments.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: CommentsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<CommentsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/comments',
                        procedure: 'comments.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            update: (
                input: CommentsUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<CommentsUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/comments/{commentId}',
                        procedure: 'comments.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            remove: (
                input: CommentsRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<CommentsRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/comments/{commentId}',
                        procedure: 'comments.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            history: (
                input: CommentsHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<CommentsHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/comments/{commentId}/history',
                        procedure: 'comments.history',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.config = {
            effective: (options?: GeneratedCallOptions) =>
                this.request<ConfigEffectiveResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/config',
                        procedure: 'config.effective',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            diff: (options?: GeneratedCallOptions) =>
                this.request<ConfigDiffResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/config/diff',
                        procedure: 'config.diff',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            export: (options?: GeneratedCallOptions) =>
                this.request<ConfigExportResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/config/export',
                        procedure: 'config.export',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            get: (input: ConfigGetRequest, options?: GeneratedCallOptions) =>
                this.request<ConfigGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/config/value',
                        procedure: 'config.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            set: (input: ConfigSetRequest, options?: GeneratedCallOptions) =>
                this.request<ConfigSetResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/config/value',
                        procedure: 'config.set',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.containers = {
            detail: (
                input: ContainersDetailRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersDetailResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/detail',
                        procedure: 'containers.detail',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            files: (
                input: ContainersFilesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersFilesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/files',
                        procedure: 'containers.files',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            fileDelete: (
                input: ContainersFileDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersFileDeleteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/files/delete',
                        procedure: 'containers.fileDelete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            fileCreateDirectory: (
                input: ContainersFileCreateDirectoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersFileCreateDirectoryResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/files/mkdir',
                        procedure: 'containers.fileCreateDirectory',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            fileRead: (
                input: ContainersFileReadRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersFileReadResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/files/read',
                        procedure: 'containers.fileRead',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            fileWrite: (
                input: ContainersFileWriteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersFileWriteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/files/write',
                        procedure: 'containers.fileWrite',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            metricHistory: (
                input: ContainersMetricHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersMetricHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/metrics/history',
                        procedure: 'containers.metricHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            metrics: (
                input: ContainersMetricsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<ContainersMetricsEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/metrics/stream',
                        procedure: 'containers.metrics',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            processes: (
                input: ContainersProcessesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersProcessesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/processes',
                        procedure: 'containers.processes',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            processSignal: (
                input: ContainersProcessSignalRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersProcessSignalResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/processes/signal',
                        procedure: 'containers.processSignal',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            terminalClose: (
                input: ContainersTerminalCloseRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersTerminalCloseResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/terminal/close',
                        procedure: 'containers.terminalClose',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            terminalHistory: (
                input: ContainersTerminalHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersTerminalHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/terminal/history',
                        procedure: 'containers.terminalHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            terminalInput: (
                input: ContainersTerminalInputRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersTerminalInputResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/terminal/input',
                        procedure: 'containers.terminalInput',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            terminalOpen: (
                input: ContainersTerminalOpenRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersTerminalOpenResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/terminal/open',
                        procedure: 'containers.terminalOpen',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            terminalResize: (
                input: ContainersTerminalResizeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersTerminalResizeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/containers/terminal/resize',
                        procedure: 'containers.terminalResize',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            terminalSessions: (
                input: ContainersTerminalSessionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ContainersTerminalSessionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/terminal/sessions',
                        procedure: 'containers.terminalSessions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            terminalStream: (
                input: ContainersTerminalStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<ContainersTerminalStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/containers/terminal/stream',
                        procedure: 'containers.terminalStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.databases = {
            branches: {
                list: (
                    input?: DatabasesBranchesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/databases/branches/list',
                            procedure: 'databases.branches.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                get: (
                    input: DatabasesBranchesGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/databases/branches/{branchId}',
                            procedure: 'databases.branches.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: DatabasesBranchesDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/databases/branches/{branchId}',
                            procedure: 'databases.branches.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                clone: (
                    input: DatabasesBranchesCloneRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesCloneResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/databases/branches/{branchId}/clone',
                            procedure: 'databases.branches.clone',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                listForSource: (
                    input: DatabasesBranchesListForSourceRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesListForSourceResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/databases/{id}/branches',
                            procedure: 'databases.branches.listForSource',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: DatabasesBranchesCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/databases/{id}/branches',
                            procedure: 'databases.branches.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                expire: (
                    input: DatabasesBranchesExpireRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DatabasesBranchesExpireResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/databases/{id}/branches/expire',
                            procedure: 'databases.branches.expire',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input?: DatabasesListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/',
                        procedure: 'databases.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: DatabasesCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/',
                        procedure: 'databases.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupExecutionList: (
                input?: DatabasesBackupExecutionListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupExecutionListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/backups/executions',
                        procedure: 'databases.backupExecutionList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            backupScheduleList: (
                input?: DatabasesBackupScheduleListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupScheduleListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/backups/schedules',
                        procedure: 'databases.backupScheduleList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            backupScheduleCreate: (
                input: DatabasesBackupScheduleCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupScheduleCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/backups/schedules',
                        procedure: 'databases.backupScheduleCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupScheduleDelete: (
                input: DatabasesBackupScheduleDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupScheduleDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/databases/backups/schedules/{id}',
                        procedure: 'databases.backupScheduleDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            backupScheduleUpdate: (
                input: DatabasesBackupScheduleUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupScheduleUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/databases/backups/schedules/{id}',
                        procedure: 'databases.backupScheduleUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupSchedulePause: (
                input: DatabasesBackupSchedulePauseRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupSchedulePauseResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/backups/schedules/{id}/pause',
                        procedure: 'databases.backupSchedulePause',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupScheduleResume: (
                input: DatabasesBackupScheduleResumeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupScheduleResumeResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/databases/backups/schedules/{id}/resume',
                        procedure: 'databases.backupScheduleResume',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            volumeBackupScheduleList: (
                input?: DatabasesVolumeBackupScheduleListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesVolumeBackupScheduleListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/volume-backup-schedules',
                        procedure: 'databases.volumeBackupScheduleList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            volumeBackupScheduleCreate: (
                input: DatabasesVolumeBackupScheduleCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesVolumeBackupScheduleCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/volume-backup-schedules',
                        procedure: 'databases.volumeBackupScheduleCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            volumeBackupScheduleDelete: (
                input: DatabasesVolumeBackupScheduleDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesVolumeBackupScheduleDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/databases/volume-backup-schedules/{id}',
                        procedure: 'databases.volumeBackupScheduleDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            volumeBackupScheduleUpdate: (
                input: DatabasesVolumeBackupScheduleUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesVolumeBackupScheduleUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/databases/volume-backup-schedules/{id}',
                        procedure: 'databases.volumeBackupScheduleUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            volumeBackupScheduleRun: (
                input: DatabasesVolumeBackupScheduleRunRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesVolumeBackupScheduleRunResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/databases/volume-backup-schedules/{id}/run',
                        procedure: 'databases.volumeBackupScheduleRun',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            volumeBackupScheduleRuns: (
                input: DatabasesVolumeBackupScheduleRunsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesVolumeBackupScheduleRunsResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/databases/volume-backup-schedules/{id}/runs',
                        procedure: 'databases.volumeBackupScheduleRuns',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            findById: (
                input: DatabasesFindByIdRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesFindByIdResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}',
                        procedure: 'databases.findById',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (
                input: DatabasesDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/databases/{id}',
                        procedure: 'databases.delete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupRun: (
                input: DatabasesBackupRunRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupRunResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/backups',
                        procedure: 'databases.backupRun',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupDestinationStatus: (
                input: DatabasesBackupDestinationStatusRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupDestinationStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/backups/destination',
                        procedure: 'databases.backupDestinationStatus',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            backupDrill: (
                input: DatabasesBackupDrillRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupDrillResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/backups/drill',
                        procedure: 'databases.backupDrill',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            backupScheduleEvents: (
                input: DatabasesBackupScheduleEventsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesBackupScheduleEventsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/backups/schedule-events',
                        procedure: 'databases.backupScheduleEvents',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            connectionHelper: (
                input: DatabasesConnectionHelperRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesConnectionHelperResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/connection-helper',
                        procedure: 'databases.connectionHelper',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            connectionString: (
                input: DatabasesConnectionStringRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesConnectionStringResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/connection-string',
                        procedure: 'databases.connectionString',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            deletePlan: (
                input: DatabasesDeletePlanRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesDeletePlanResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/delete-plan',
                        procedure: 'databases.deletePlan',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            haStatus: (
                input: DatabasesHaStatusRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesHaStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/ha',
                        procedure: 'databases.haStatus',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            haDisable: (
                input: DatabasesHaDisableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesHaDisableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/ha/disable',
                        procedure: 'databases.haDisable',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            haEnable: (
                input: DatabasesHaEnableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesHaEnableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/ha/enable',
                        procedure: 'databases.haEnable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            haFailover: (
                input: DatabasesHaFailoverRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesHaFailoverResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/ha/failover',
                        procedure: 'databases.haFailover',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            haUpdate: (
                input: DatabasesHaUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesHaUpdateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/ha/update',
                        procedure: 'databases.haUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            health: (
                input: DatabasesHealthRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesHealthResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/health',
                        procedure: 'databases.health',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            importDump: (
                input: DatabasesImportDumpRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesImportDumpResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/import',
                        procedure: 'databases.importDump',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            importExecutionList: (
                input: DatabasesImportExecutionListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesImportExecutionListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/imports',
                        procedure: 'databases.importExecutionList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            importExecutionGet: (
                input: DatabasesImportExecutionGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesImportExecutionGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/imports/{executionId}',
                        procedure: 'databases.importExecutionGet',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            importExecutionStream: (
                input: DatabasesImportExecutionStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<DatabasesImportExecutionStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/databases/{id}/imports/{executionId}/stream',
                        procedure: 'databases.importExecutionStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            operations: (
                input: DatabasesOperationsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesOperationsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/operations',
                        procedure: 'databases.operations',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            operation: (
                input: DatabasesOperationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesOperationResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/databases/{id}/operations/{operationId}',
                        procedure: 'databases.operation',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pitrStatus: (
                input: DatabasesPitrStatusRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/pitr',
                        procedure: 'databases.pitrStatus',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pitrBaseBackup: (
                input: DatabasesPitrBaseBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrBaseBackupResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/pitr/base',
                        procedure: 'databases.pitrBaseBackup',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pitrDisable: (
                input: DatabasesPitrDisableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrDisableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/pitr/disable',
                        procedure: 'databases.pitrDisable',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pitrEnable: (
                input: DatabasesPitrEnableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrEnableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/pitr/enable',
                        procedure: 'databases.pitrEnable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pitrRestore: (
                input: DatabasesPitrRestoreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrRestoreResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/pitr/restore',
                        procedure: 'databases.pitrRestore',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pitrRestorePlan: (
                input: DatabasesPitrRestorePlanRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrRestorePlanResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/pitr/restore/plan',
                        procedure: 'databases.pitrRestorePlan',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pitrRestoreHistory: (
                input: DatabasesPitrRestoreHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrRestoreHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/pitr/restores',
                        procedure: 'databases.pitrRestoreHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pitrRollback: (
                input: DatabasesPitrRollbackRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrRollbackResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/pitr/rollback',
                        procedure: 'databases.pitrRollback',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pitrWal: (
                input: DatabasesPitrWalRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesPitrWalResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/databases/{id}/pitr/wal',
                        procedure: 'databases.pitrWal',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            resize: (
                input: DatabasesResizeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesResizeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/resize',
                        procedure: 'databases.resize',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            restart: (
                input: DatabasesRestartRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesRestartResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/restart',
                        procedure: 'databases.restart',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restore: (
                input: DatabasesRestoreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesRestoreResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/restore',
                        procedure: 'databases.restore',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rotateCredentials: (
                input: DatabasesRotateCredentialsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesRotateCredentialsResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/rotate-credentials',
                        procedure: 'databases.rotateCredentials',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            start: (
                input: DatabasesStartRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesStartResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/start',
                        procedure: 'databases.start',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            stop: (
                input: DatabasesStopRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesStopResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/stop',
                        procedure: 'databases.stop',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upgradeEngine: (
                input: DatabasesUpgradeEngineRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DatabasesUpgradeEngineResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/databases/{id}/upgrade',
                        procedure: 'databases.upgradeEngine',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.declarative = {
            environments: {
                list: (
                    input?: DeclarativeEnvironmentsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeEnvironmentsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/declarative/environments',
                            procedure: 'declarative.environments.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                clone: (
                    input: DeclarativeEnvironmentsCloneRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeEnvironmentsCloneResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/{projectId}/declarative/environments/{environmentId}/clone',
                            procedure: 'declarative.environments.clone',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                pause: (
                    input: DeclarativeEnvironmentsPauseRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeEnvironmentsPauseResponse>(
                        {
                            method: 'PUT',
                            pathTemplate:
                                '/projects/{projectId}/declarative/environments/{environmentId}/pause',
                            procedure: 'declarative.environments.pause',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                promote: (
                    input: DeclarativeEnvironmentsPromoteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeEnvironmentsPromoteResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/{projectId}/declarative/environments/{environmentId}/promote',
                            procedure: 'declarative.environments.promote',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            matrix: {
                read: (
                    input: DeclarativeMatrixReadRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeMatrixReadResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/projects/{projectId}/declarative/matrix',
                            procedure: 'declarative.matrix.read',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                save: (
                    input: DeclarativeMatrixSaveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeMatrixSaveResponse>(
                        {
                            method: 'PUT',
                            pathTemplate:
                                '/projects/{projectId}/declarative/matrix',
                            procedure: 'declarative.matrix.save',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                copy: (
                    input: DeclarativeMatrixCopyRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeMatrixCopyResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/{projectId}/declarative/matrix/copy',
                            procedure: 'declarative.matrix.copy',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                preview: (
                    input: DeclarativeMatrixPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeMatrixPreviewResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/{projectId}/declarative/matrix/preview',
                            procedure: 'declarative.matrix.preview',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            secrets: {
                list: (
                    input: DeclarativeSecretsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeSecretsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/projects/{projectId}/declarative/secrets',
                            procedure: 'declarative.secrets.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: DeclarativeSecretsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeSecretsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/{projectId}/declarative/secrets',
                            procedure: 'declarative.secrets.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: DeclarativeSecretsRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<DeclarativeSecretsRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/projects/{projectId}/declarative/secrets/{name}',
                            procedure: 'declarative.secrets.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            apply: (
                input: DeclarativeApplyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DeclarativeApplyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/projects/{projectId}/declarative/apply',
                        procedure: 'declarative.apply',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            drift: (
                input: DeclarativeDriftRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DeclarativeDriftResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/projects/{projectId}/declarative/drift',
                        procedure: 'declarative.drift',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            history: (
                input: DeclarativeHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DeclarativeHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/projects/{projectId}/declarative/history',
                        procedure: 'declarative.history',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            plan: (
                input: DeclarativePlanRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DeclarativePlanResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/projects/{projectId}/declarative/plan',
                        procedure: 'declarative.plan',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.devSessions = {
            setCapability: (
                input: DevSessionsSetCapabilityRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DevSessionsSetCapabilityResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/dev-sessions/capability',
                        procedure: 'devSessions.setCapability',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            current: (
                input: DevSessionsCurrentRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DevSessionsCurrentResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/dev-sessions/current',
                        procedure: 'devSessions.current',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            heartbeat: (
                input: DevSessionsHeartbeatRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DevSessionsHeartbeatResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/dev-sessions/heartbeat',
                        procedure: 'devSessions.heartbeat',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            history: (
                input: DevSessionsHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DevSessionsHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/dev-sessions/history',
                        procedure: 'devSessions.history',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            start: (
                input: DevSessionsStartRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DevSessionsStartResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/dev-sessions/start',
                        procedure: 'devSessions.start',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            stop: (
                input: DevSessionsStopRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DevSessionsStopResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/dev-sessions/stop',
                        procedure: 'devSessions.stop',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.diagnostics = {
            collect: (
                input: DiagnosticsCollectRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DiagnosticsCollectResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/diagnostics/collect',
                        procedure: 'diagnostics.collect',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            list: (
                input?: DiagnosticsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DiagnosticsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/diagnostics/list',
                        procedure: 'diagnostics.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            get: (
                input: DiagnosticsGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DiagnosticsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/diagnostics/{id}',
                        procedure: 'diagnostics.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            download: (
                input: DiagnosticsDownloadRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DiagnosticsDownloadResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/diagnostics/{id}/download',
                        procedure: 'diagnostics.download',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upload: (
                input: DiagnosticsUploadRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DiagnosticsUploadResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/diagnostics/{id}/upload',
                        procedure: 'diagnostics.upload',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.dockerCleanup = {
            policy: (options?: GeneratedCallOptions) =>
                this.request<DockerCleanupPolicyResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cleanup/policy',
                        procedure: 'dockerCleanup.policy',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updatePolicy: (
                input: DockerCleanupUpdatePolicyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DockerCleanupUpdatePolicyResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/cleanup/policy',
                        procedure: 'dockerCleanup.updatePolicy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            run: (
                input: DockerCleanupRunRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DockerCleanupRunResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/cleanup/run',
                        procedure: 'dockerCleanup.run',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            runs: (
                input?: DockerCleanupRunsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DockerCleanupRunsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cleanup/runs',
                        procedure: 'dockerCleanup.runs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            runDetail: (
                input: DockerCleanupRunDetailRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<DockerCleanupRunDetailResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cleanup/runs/{id}',
                        procedure: 'dockerCleanup.runDetail',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            status: (options?: GeneratedCallOptions) =>
                this.request<DockerCleanupStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/cleanup/status',
                        procedure: 'dockerCleanup.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.edge = {
            list: (input?: EdgeListRequest, options?: GeneratedCallOptions) =>
                this.request<EdgeListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/edge-functions',
                        procedure: 'edge.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: EdgeCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/edge-functions',
                        procedure: 'edge.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: EdgeGetRequest, options?: GeneratedCallOptions) =>
                this.request<EdgeGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/edge-functions/{id}',
                        procedure: 'edge.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (
                input: EdgeDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/edge-functions/{id}',
                        procedure: 'edge.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: EdgeUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/edge-functions/{id}',
                        procedure: 'edge.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deploy: (
                input: EdgeDeployRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeDeployResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/edge-functions/{id}/deploy',
                        procedure: 'edge.deploy',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            deployments: (
                input: EdgeDeploymentsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeDeploymentsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/edge-functions/{id}/deployments',
                        procedure: 'edge.deployments',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            rollback: (
                input: EdgeRollbackRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeRollbackResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/edge-functions/{id}/rollback',
                        procedure: 'edge.rollback',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            versions: (
                input: EdgeVersionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EdgeVersionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/edge-functions/{id}/versions',
                        procedure: 'edge.versions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.email = {
            status: (options?: GeneratedCallOptions) =>
                this.request<EmailStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/email',
                        procedure: 'email.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            update: (
                input: EmailUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EmailUpdateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/email',
                        procedure: 'email.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            test: (input: EmailTestRequest, options?: GeneratedCallOptions) =>
                this.request<EmailTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/email/test',
                        procedure: 'email.test',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.environmentsClone = {
            cloneManifest: (
                input: EnvironmentsCloneCloneManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsCloneCloneManifestResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/environments/{environmentId}/clone-manifest',
                        procedure: 'environmentsClone.cloneManifest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.environmentsDiff = {
            diff: (
                input: EnvironmentsDiffDiffRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsDiffDiffResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/projects/{projectId}/environments/diff',
                        procedure: 'environmentsDiff.diff',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.environmentsMatrix = {
            get: (
                input: EnvironmentsMatrixGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsMatrixGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/projects/{projectId}/environments/matrix',
                        procedure: 'environmentsMatrix.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            setDefault: (
                input: EnvironmentsMatrixSetDefaultRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsMatrixSetDefaultResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/environments/matrix/defaults',
                        procedure: 'environmentsMatrix.setDefault',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            setOverride: (
                input: EnvironmentsMatrixSetOverrideRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsMatrixSetOverrideResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/environments/matrix/overrides',
                        procedure: 'environmentsMatrix.setOverride',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            clearOverride: (
                input: EnvironmentsMatrixClearOverrideRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsMatrixClearOverrideResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/environments/matrix/overrides/clear',
                        procedure: 'environmentsMatrix.clearOverride',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.environmentsPause = {
            getState: (
                input: EnvironmentsPauseGetStateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsPauseGetStateResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/projects/{projectId}/environments/{environmentId}/pause',
                        procedure: 'environmentsPause.getState',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pause: (
                input: EnvironmentsPausePauseRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsPausePauseResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/environments/{environmentId}/pause',
                        procedure: 'environmentsPause.pause',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            resume: (
                input: EnvironmentsPauseResumeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<EnvironmentsPauseResumeResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/environments/{environmentId}/resume',
                        procedure: 'environmentsPause.resume',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.flags = {
            list: (input?: FlagsListRequest, options?: GeneratedCallOptions) =>
                this.request<FlagsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/flags',
                        procedure: 'flags.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: FlagsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FlagsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/flags',
                        procedure: 'flags.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            evaluate: (
                input: FlagsEvaluateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FlagsEvaluateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/flags/evaluate',
                        procedure: 'flags.evaluate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: FlagsGetRequest, options?: GeneratedCallOptions) =>
                this.request<FlagsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/flags/{id}',
                        procedure: 'flags.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (
                input: FlagsDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FlagsDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/flags/{id}',
                        procedure: 'flags.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: FlagsUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FlagsUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/flags/{id}',
                        procedure: 'flags.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            events: (
                input: FlagsEventsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FlagsEventsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/flags/{id}/events',
                        procedure: 'flags.events',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.fleet = {
            activity: (
                input?: FleetActivityRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetActivityResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/activity',
                        procedure: 'fleet.activity',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            activityStream: (
                input?: FleetActivityStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<FleetActivityStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/activity/stream',
                        procedure: 'fleet.activityStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            admissions: (
                input?: FleetAdmissionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetAdmissionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/admissions',
                        procedure: 'fleet.admissions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            resolveAdmission: (
                input: FleetResolveAdmissionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetResolveAdmissionResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/admissions/resolve',
                        procedure: 'fleet.resolveAdmission',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            containers: (
                input?: FleetContainersRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetContainersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/containers',
                        procedure: 'fleet.containers',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            containerAction: (
                input: FleetContainerActionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetContainerActionResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/containers/action',
                        procedure: 'fleet.containerAction',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            containerLogs: (
                input: FleetContainerLogsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetContainerLogsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/containers/logs',
                        procedure: 'fleet.containerLogs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            eventRetention: (options?: GeneratedCallOptions) =>
                this.request<FleetEventRetentionResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/events/retention',
                        procedure: 'fleet.eventRetention',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updateEventRetention: (
                input: FleetUpdateEventRetentionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetUpdateEventRetentionResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/events/retention',
                        procedure: 'fleet.updateEventRetention',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            issueGuest: (
                input: FleetIssueGuestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetIssueGuestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/guests/issue',
                        procedure: 'fleet.issueGuest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            revokeGuest: (
                input: FleetRevokeGuestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRevokeGuestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/guests/revoke',
                        procedure: 'fleet.revokeGuest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            images: (
                input?: FleetImagesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetImagesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/images',
                        procedure: 'fleet.images',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            pruneImages: (
                input: FleetPruneImagesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetPruneImagesResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/images/prune',
                        procedure: 'fleet.pruneImages',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pullImage: (
                input: FleetPullImageRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetPullImageResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/images/pull',
                        procedure: 'fleet.pullImage',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            imageScan: (
                input: FleetImageScanRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<FleetImageScanEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/images/scan',
                        procedure: 'fleet.imageScan',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            imageScanHistory: (
                input: FleetImageScanHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetImageScanHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/images/scan-history',
                        procedure: 'fleet.imageScanHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            imageScanPolicy: (options?: GeneratedCallOptions) =>
                this.request<FleetImageScanPolicyResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/images/scan-policy',
                        procedure: 'fleet.imageScanPolicy',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updateImageScanPolicy: (
                input: FleetUpdateImageScanPolicyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetUpdateImageScanPolicyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/images/scan-policy',
                        procedure: 'fleet.updateImageScanPolicy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            imageScanRollup: (options?: GeneratedCallOptions) =>
                this.request<FleetImageScanRollupResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/images/scan-rollup',
                        procedure: 'fleet.imageScanRollup',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            issueJoinToken: (
                input: FleetIssueJoinTokenRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetIssueJoinTokenResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/join-tokens/issue',
                        procedure: 'fleet.issueJoinToken',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            revokeJoinToken: (
                input: FleetRevokeJoinTokenRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRevokeJoinTokenResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/join-tokens/revoke',
                        procedure: 'fleet.revokeJoinToken',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            membership: (
                input?: FleetMembershipRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetMembershipResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/membership',
                        procedure: 'fleet.membership',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            retryOverlay: (
                input?: FleetRetryOverlayRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRetryOverlayResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/membership/retry-overlay',
                        procedure: 'fleet.retryOverlay',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            node: (input: FleetNodeRequest, options?: GeneratedCallOptions) =>
                this.request<FleetNodeResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/node',
                        procedure: 'fleet.node',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            saveAllocation: (
                input: FleetSaveAllocationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetSaveAllocationResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/allocation',
                        procedure: 'fleet.saveAllocation',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteAllocation: (
                input: FleetDeleteAllocationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetDeleteAllocationResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/allocation/delete',
                        procedure: 'fleet.deleteAllocation',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            setCapacity: (
                input: FleetSetCapacityRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetSetCapacityResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/capacity',
                        procedure: 'fleet.setCapacity',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            changeNode: (
                input: FleetChangeNodeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetChangeNodeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/change',
                        procedure: 'fleet.changeNode',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            nodeEvacuation: (options?: GeneratedCallOptions) =>
                this.request<FleetNodeEvacuationResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/nodes/evacuation',
                        procedure: 'fleet.nodeEvacuation',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            triggerNodeEvacuation: (
                input: FleetTriggerNodeEvacuationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetTriggerNodeEvacuationResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/evacuation/trigger',
                        procedure: 'fleet.triggerNodeEvacuation',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            applyNodeLifecycle: (
                input: FleetApplyNodeLifecycleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetApplyNodeLifecycleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/lifecycle/apply',
                        procedure: 'fleet.applyNodeLifecycle',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            previewNodeLifecycle: (
                input: FleetPreviewNodeLifecycleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetPreviewNodeLifecycleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/lifecycle/preview',
                        procedure: 'fleet.previewNodeLifecycle',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            updateNode: (
                input: FleetUpdateNodeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetUpdateNodeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/nodes/update',
                        procedure: 'fleet.updateNode',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            overview: (options?: GeneratedCallOptions) =>
                this.request<FleetOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/overview',
                        procedure: 'fleet.overview',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            platformServices: (options?: GeneratedCallOptions) =>
                this.request<FleetPlatformServicesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/platform-services',
                        procedure: 'fleet.platformServices',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            regionFailoverDecisions: (
                input?: FleetRegionFailoverDecisionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRegionFailoverDecisionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/regions/failover/decisions',
                        procedure: 'fleet.regionFailoverDecisions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            planRegionFailover: (
                input: FleetPlanRegionFailoverRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetPlanRegionFailoverResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/regions/failover/plan',
                        procedure: 'fleet.planRegionFailover',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            serviceProvenance: (
                input?: FleetServiceProvenanceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetServiceProvenanceResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/service-provenance',
                        procedure: 'fleet.serviceProvenance',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            swarmEvents: (
                input?: FleetSwarmEventsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetSwarmEventsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/swarm/events',
                        procedure: 'fleet.swarmEvents',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            swarmNetworks: (
                input?: FleetSwarmNetworksRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetSwarmNetworksResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/swarm/networks',
                        procedure: 'fleet.swarmNetworks',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            swarmService: (
                input: FleetSwarmServiceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetSwarmServiceResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/swarm/service',
                        procedure: 'fleet.swarmService',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            swarmServices: (options?: GeneratedCallOptions) =>
                this.request<FleetSwarmServicesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/swarm/services',
                        procedure: 'fleet.swarmServices',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            forceUpdateSwarmService: (
                input: FleetForceUpdateSwarmServiceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetForceUpdateSwarmServiceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/swarm/services/force-update',
                        procedure: 'fleet.forceUpdateSwarmService',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeSwarmService: (
                input: FleetRemoveSwarmServiceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRemoveSwarmServiceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/swarm/services/remove',
                        procedure: 'fleet.removeSwarmService',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rollbackSwarmService: (
                input: FleetRollbackSwarmServiceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRollbackSwarmServiceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/swarm/services/rollback',
                        procedure: 'fleet.rollbackSwarmService',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            scaleSwarmService: (
                input: FleetScaleSwarmServiceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetScaleSwarmServiceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/swarm/services/scale',
                        procedure: 'fleet.scaleSwarmService',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            tasks: (
                input?: FleetTasksRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetTasksResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/tasks',
                        procedure: 'fleet.tasks',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            volumes: (
                input?: FleetVolumesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetVolumesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/volumes',
                        procedure: 'fleet.volumes',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            removeVolume: (
                input: FleetRemoveVolumeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<FleetRemoveVolumeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/volumes/remove',
                        procedure: 'fleet.removeVolume',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.groupAccess = {
            create: (
                input: GroupAccessCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupAccessCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/access/grants',
                        procedure: 'groupAccess.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            remove: (
                input: GroupAccessRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupAccessRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/groups/access/grants/{grantId}',
                        procedure: 'groupAccess.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: GroupAccessUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupAccessUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/groups/access/grants/{grantId}',
                        procedure: 'groupAccess.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            effective: (
                input: GroupAccessEffectiveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupAccessEffectiveResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/groups/{groupId}/access/effective',
                        procedure: 'groupAccess.effective',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            list: (
                input: GroupAccessListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupAccessListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/groups/{groupId}/access/grants',
                        procedure: 'groupAccess.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.groups = {
            dependencies: {
                effective: (
                    input: GroupsDependenciesEffectiveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsDependenciesEffectiveResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/groups/dependencies/effective/{serviceId}',
                            procedure: 'groups.dependencies.effective',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                list: (
                    input: GroupsDependenciesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsDependenciesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/groups/{groupId}/dependencies',
                            procedure: 'groups.dependencies.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                add: (
                    input: GroupsDependenciesAddRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsDependenciesAddResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/groups/{groupId}/dependencies',
                            procedure: 'groups.dependencies.add',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: GroupsDependenciesRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsDependenciesRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/groups/{groupId}/dependencies/{id}',
                            procedure: 'groups.dependencies.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            settings: {
                read: (
                    input: GroupsSettingsReadRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsSettingsReadResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/groups/{groupId}/settings',
                            procedure: 'groups.settings.read',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                patch: (
                    input: GroupsSettingsPatchRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsSettingsPatchResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate: '/groups/{groupId}/settings',
                            procedure: 'groups.settings.patch',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                explain: (
                    input: GroupsSettingsExplainRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<GroupsSettingsExplainResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/groups/{groupId}/settings/explain',
                            procedure: 'groups.settings.explain',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            create: (
                input: GroupsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups',
                        procedure: 'groups.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            save: (input: GroupsSaveRequest, options?: GeneratedCallOptions) =>
                this.request<GroupsSaveResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/apply',
                        procedure: 'groups.save',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            setBlueprint: (
                input: GroupsSetBlueprintRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsSetBlueprintResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/blueprint',
                        procedure: 'groups.setBlueprint',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            declareEnvironment: (
                input: GroupsDeclareEnvironmentRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsDeclareEnvironmentResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/environments',
                        procedure: 'groups.declareEnvironment',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeEnvironment: (
                input: GroupsRemoveEnvironmentRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsRemoveEnvironmentResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/groups/environments/{environmentId}',
                        procedure: 'groups.removeEnvironment',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateEnvironment: (
                input: GroupsUpdateEnvironmentRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsUpdateEnvironmentResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/groups/environments/{environmentId}',
                        procedure: 'groups.updateEnvironment',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            moveService: (
                input: GroupsMoveServiceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsMoveServiceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/move-service',
                        procedure: 'groups.moveService',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            schema: (options?: GeneratedCallOptions) =>
                this.request<GroupsSchemaResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/groups/schema',
                        procedure: 'groups.schema',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            setSetting: (
                input: GroupsSetSettingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsSetSettingResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/settings',
                        procedure: 'groups.setSetting',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            resetSetting: (
                input: GroupsResetSettingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsResetSettingResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/groups/settings/{settingId}',
                        procedure: 'groups.resetSetting',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            sync: (input: GroupsSyncRequest, options?: GeneratedCallOptions) =>
                this.request<GroupsSyncResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/sync',
                        procedure: 'groups.sync',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            tree: (input: GroupsTreeRequest, options?: GeneratedCallOptions) =>
                this.request<GroupsTreeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/groups/tree',
                        procedure: 'groups.tree',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            remove: (
                input: GroupsRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/groups/{groupId}',
                        procedure: 'groups.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: GroupsUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/groups/{groupId}',
                        procedure: 'groups.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            domains: (
                input: GroupsDomainsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<GroupsDomainsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/groups/{groupId}/domains',
                        procedure: 'groups.domains',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.health = {
            status: (options?: GeneratedCallOptions) =>
                this.request<HealthStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/health/status',
                        procedure: 'health.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.i18n = {
            getPreference: (options?: GeneratedCallOptions) =>
                this.request<I18nGetPreferenceResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/i18n/preference',
                        procedure: 'i18n.getPreference',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            setPreference: (
                input: I18nSetPreferenceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<I18nSetPreferenceResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/i18n/preference',
                        procedure: 'i18n.setPreference',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.identitySso = {
            domains: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<IdentitySsoDomainsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/identity-sso/domains',
                            procedure: 'identitySso.domains.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                createChallenge: (
                    input: IdentitySsoDomainsCreateChallengeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoDomainsCreateChallengeResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/domains',
                            procedure: 'identitySso.domains.createChallenge',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                verify: (
                    input: IdentitySsoDomainsVerifyRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoDomainsVerifyResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/domains/verify',
                            procedure: 'identitySso.domains.verify',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: IdentitySsoDomainsRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoDomainsRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/identity-sso/domains/{id}',
                            procedure: 'identitySso.domains.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            providers: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<IdentitySsoProvidersListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/identity-sso/providers',
                            procedure: 'identitySso.providers.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: IdentitySsoProvidersCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoProvidersCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/providers',
                            procedure: 'identitySso.providers.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                probe: (
                    input: IdentitySsoProvidersProbeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoProvidersProbeResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/providers/probe',
                            procedure: 'identitySso.providers.probe',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                reload: (
                    input?: IdentitySsoProvidersReloadRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoProvidersReloadResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/providers/reload',
                            procedure: 'identitySso.providers.reload',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                status: (options?: GeneratedCallOptions) =>
                    this.request<IdentitySsoProvidersStatusResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/identity-sso/providers/status',
                            procedure: 'identitySso.providers.status',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                remove: (
                    input: IdentitySsoProvidersRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoProvidersRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/identity-sso/providers/{id}',
                            procedure: 'identitySso.providers.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: IdentitySsoProvidersUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoProvidersUpdateResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate: '/identity-sso/providers/{id}',
                            procedure: 'identitySso.providers.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            scimGroups: {
                list: (
                    input?: IdentitySsoScimGroupsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoScimGroupsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/identity-sso/scim-groups',
                            procedure: 'identitySso.scimGroups.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                setRole: (
                    input: IdentitySsoScimGroupsSetRoleRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoScimGroupsSetRoleResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate: '/identity-sso/scim-groups/{id}',
                            procedure: 'identitySso.scimGroups.setRole',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            scimTokens: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<IdentitySsoScimTokensListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/identity-sso/scim-tokens',
                            procedure: 'identitySso.scimTokens.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: IdentitySsoScimTokensCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoScimTokensCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/scim-tokens',
                            procedure: 'identitySso.scimTokens.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: IdentitySsoScimTokensRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoScimTokensRevokeResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/identity-sso/scim-tokens/{id}',
                            procedure: 'identitySso.scimTokens.revoke',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            securityPolicy: {
                get: (options?: GeneratedCallOptions) =>
                    this.request<IdentitySsoSecurityPolicyGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/identity-sso/security/mfa-policy',
                            procedure: 'identitySso.securityPolicy.get',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                update: (
                    input: IdentitySsoSecurityPolicyUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IdentitySsoSecurityPolicyUpdateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/identity-sso/security/mfa-policy',
                            procedure: 'identitySso.securityPolicy.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            publicProviders: (options?: GeneratedCallOptions) =>
                this.request<IdentitySsoPublicProvidersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/identity-sso/public/providers',
                        procedure: 'identitySso.publicProviders',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.inbox = {
            list: (input?: InboxListRequest, options?: GeneratedCallOptions) =>
                this.request<InboxListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/inbox',
                        procedure: 'inbox.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            approvalList: (options?: GeneratedCallOptions) =>
                this.request<InboxApprovalListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/inbox/approvals',
                        procedure: 'inbox.approvalList',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            approvalDecide: (
                input: InboxApprovalDecideRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxApprovalDecideResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/approvals/{id}/decide',
                        procedure: 'inbox.approvalDecide',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            attentionList: (
                input?: InboxAttentionListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxAttentionListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/inbox/attention',
                        procedure: 'inbox.attentionList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            attentionAssign: (
                input: InboxAttentionAssignRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxAttentionAssignResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/attention/assign',
                        procedure: 'inbox.attentionAssign',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            attentionSnooze: (
                input: InboxAttentionSnoozeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxAttentionSnoozeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/attention/snooze',
                        procedure: 'inbox.attentionSnooze',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            bell: (options?: GeneratedCallOptions) =>
                this.request<InboxBellResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/inbox/bell',
                        procedure: 'inbox.bell',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            dismiss: (
                input: InboxDismissRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxDismissResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/dismiss',
                        procedure: 'inbox.dismiss',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentList: (
                input?: InboxIncidentListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/inbox/incidents',
                        procedure: 'inbox.incidentList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentGet: (
                input: InboxIncidentGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/inbox/incidents/{incidentId}',
                        procedure: 'inbox.incidentGet',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentAck: (
                input: InboxIncidentAckRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentAckResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/incidents/{incidentId}/ack',
                        procedure: 'inbox.incidentAck',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentClose: (
                input: InboxIncidentCloseRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentCloseResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/incidents/{incidentId}/close',
                        procedure: 'inbox.incidentClose',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentNote: (
                input: InboxIncidentNoteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentNoteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/incidents/{incidentId}/note',
                        procedure: 'inbox.incidentNote',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentPostmortemGet: (
                input: InboxIncidentPostmortemGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem',
                        procedure: 'inbox.incidentPostmortemGet',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentPostmortemCreate: (
                input: InboxIncidentPostmortemCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem',
                        procedure: 'inbox.incidentPostmortemCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentPostmortemUpdate: (
                input: InboxIncidentPostmortemUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem',
                        procedure: 'inbox.incidentPostmortemUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentPostmortemActionCreate: (
                input: InboxIncidentPostmortemActionCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemActionCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem/actions',
                        procedure: 'inbox.incidentPostmortemActionCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentPostmortemActionDelete: (
                input: InboxIncidentPostmortemActionDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemActionDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem/actions/{actionId}',
                        procedure: 'inbox.incidentPostmortemActionDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentPostmortemActionUpdate: (
                input: InboxIncidentPostmortemActionUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemActionUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem/actions/{actionId}',
                        procedure: 'inbox.incidentPostmortemActionUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentPostmortemApprove: (
                input: InboxIncidentPostmortemApproveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemApproveResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem/approve',
                        procedure: 'inbox.incidentPostmortemApprove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentPostmortemPublish: (
                input: InboxIncidentPostmortemPublishRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentPostmortemPublishResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/inbox/incidents/{incidentId}/postmortem/publish',
                        procedure: 'inbox.incidentPostmortemPublish',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentVerify: (
                input: InboxIncidentVerifyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxIncidentVerifyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/incidents/{incidentId}/verify',
                        procedure: 'inbox.incidentVerify',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restore: (
                input: InboxRestoreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxRestoreResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/restore',
                        procedure: 'inbox.restore',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            markSeen: (
                input: InboxMarkSeenRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxMarkSeenResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/seen',
                        procedure: 'inbox.markSeen',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            snooze: (
                input: InboxSnoozeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<InboxSnoozeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/inbox/snooze',
                        procedure: 'inbox.snooze',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.ingress = {
            chains: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<IngressChainsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/ingress/chains',
                            procedure: 'ingress.chains.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: IngressChainsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressChainsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/ingress/chains',
                            procedure: 'ingress.chains.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: IngressChainsGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressChainsGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/ingress/chains/{id}',
                            procedure: 'ingress.chains.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: IngressChainsUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressChainsUpdateResponse>(
                        {
                            method: 'PUT',
                            pathTemplate: '/ingress/chains/{id}',
                            procedure: 'ingress.chains.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: IngressChainsRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressChainsRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/ingress/chains/{id}',
                            procedure: 'ingress.chains.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                preview: (
                    input: IngressChainsPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressChainsPreviewResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/ingress/chains/{id}/preview',
                            procedure: 'ingress.chains.preview',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            routes: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<IngressRoutesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/ingress/routes',
                            procedure: 'ingress.routes.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: IngressRoutesCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressRoutesCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/ingress/routes',
                            procedure: 'ingress.routes.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: IngressRoutesGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressRoutesGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/ingress/routes/{id}',
                            procedure: 'ingress.routes.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: IngressRoutesUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressRoutesUpdateResponse>(
                        {
                            method: 'PUT',
                            pathTemplate: '/ingress/routes/{id}',
                            procedure: 'ingress.routes.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: IngressRoutesRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IngressRoutesRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/ingress/routes/{id}',
                            procedure: 'ingress.routes.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            compiled: (
                input: IngressCompiledRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressCompiledResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ingress/compiled',
                        procedure: 'ingress.compiled',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            kinds: (options?: GeneratedCallOptions) =>
                this.request<IngressKindsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ingress/kinds',
                        procedure: 'ingress.kinds',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            list: (options?: GeneratedCallOptions) =>
                this.request<IngressListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ingress/middlewares',
                        procedure: 'ingress.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: IngressCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ingress/middlewares',
                        procedure: 'ingress.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: IngressGetRequest, options?: GeneratedCallOptions) =>
                this.request<IngressGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ingress/middlewares/{id}',
                        procedure: 'ingress.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: IngressUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/ingress/middlewares/{id}',
                        procedure: 'ingress.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            remove: (
                input: IngressRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/ingress/middlewares/{id}',
                        procedure: 'ingress.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            values: (
                input: IngressValuesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressValuesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ingress/middlewares/{id}/values',
                        procedure: 'ingress.values',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upsertValue: (
                input: IngressUpsertValueRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressUpsertValueResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ingress/middlewares/{id}/values',
                        procedure: 'ingress.upsertValue',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteValue: (
                input: IngressDeleteValueRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressDeleteValueResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/ingress/middlewares/{id}/values/{valueId}',
                        procedure: 'ingress.deleteValue',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            preview: (
                input: IngressPreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressPreviewResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ingress/preview',
                        procedure: 'ingress.preview',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            publish: (
                input: IngressPublishRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressPublishResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ingress/publish',
                        procedure: 'ingress.publish',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rollback: (
                input: IngressRollbackRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressRollbackResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/ingress/rollback',
                        procedure: 'ingress.rollback',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            snapshots: (
                input?: IngressSnapshotsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IngressSnapshotsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/ingress/snapshots',
                        procedure: 'ingress.snapshots',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.integrations = {
            gitProviders: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<IntegrationsGitProvidersListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/integrations/git-providers',
                            procedure: 'integrations.gitProviders.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                get: (
                    input: IntegrationsGitProvidersGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<IntegrationsGitProvidersGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/integrations/git-providers/{id}',
                            procedure: 'integrations.gitProviders.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            bitbucketAccountCreate: (
                input: IntegrationsBitbucketAccountCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketAccountCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/bitbucket-accounts',
                        procedure: 'integrations.bitbucketAccountCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            bitbucketAccountDelete: (
                input: IntegrationsBitbucketAccountDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketAccountDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/integrations/bitbucket-accounts/{id}',
                        procedure: 'integrations.bitbucketAccountDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            bitbucketAccountUpdate: (
                input: IntegrationsBitbucketAccountUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketAccountUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/integrations/bitbucket-accounts/{id}',
                        procedure: 'integrations.bitbucketAccountUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            bitbucketRepos: (
                input?: IntegrationsBitbucketReposRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketReposResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/bitbucket/repos',
                        procedure: 'integrations.bitbucketRepos',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            bitbucketBranches: (
                input: IntegrationsBitbucketBranchesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketBranchesResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/integrations/bitbucket/repos/{workspace}/{repo}/branches',
                        procedure: 'integrations.bitbucketBranches',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            bitbucketTags: (
                input: IntegrationsBitbucketTagsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketTagsResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/integrations/bitbucket/repos/{workspace}/{repo}/tags',
                        procedure: 'integrations.bitbucketTags',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            bitbucketWorkspaces: (
                input?: IntegrationsBitbucketWorkspacesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsBitbucketWorkspacesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/bitbucket/workspaces',
                        procedure: 'integrations.bitbucketWorkspaces',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            channels: (options?: GeneratedCallOptions) =>
                this.request<IntegrationsChannelsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/channels',
                        procedure: 'integrations.channels',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            channelCreate: (
                input: IntegrationsChannelCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsChannelCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/channels',
                        procedure: 'integrations.channelCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            channelDelete: (
                input: IntegrationsChannelDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsChannelDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/integrations/channels/{id}',
                        procedure: 'integrations.channelDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            channelUpdate: (
                input: IntegrationsChannelUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsChannelUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/integrations/channels/{id}',
                        procedure: 'integrations.channelUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            channelTest: (
                input: IntegrationsChannelTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsChannelTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/channels/{id}/test',
                        procedure: 'integrations.channelTest',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            deliveries: (
                input?: IntegrationsDeliveriesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsDeliveriesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/deliveries',
                        procedure: 'integrations.deliveries',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            giteaAccountCreate: (
                input: IntegrationsGiteaAccountCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGiteaAccountCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/gitea-accounts',
                        procedure: 'integrations.giteaAccountCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            giteaAccountDelete: (
                input: IntegrationsGiteaAccountDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGiteaAccountDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/integrations/gitea-accounts/{id}',
                        procedure: 'integrations.giteaAccountDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            giteaAccountUpdate: (
                input: IntegrationsGiteaAccountUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGiteaAccountUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/integrations/gitea-accounts/{id}',
                        procedure: 'integrations.giteaAccountUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubAppCreate: (
                input: IntegrationsGithubAppCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubAppCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/github-apps',
                        procedure: 'integrations.githubAppCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubInstallFinish: (
                input: IntegrationsGithubInstallFinishRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubInstallFinishResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/integrations/github-apps/install/finish',
                        procedure: 'integrations.githubInstallFinish',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubManifestFinish: (
                input: IntegrationsGithubManifestFinishRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubManifestFinishResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/integrations/github-apps/manifest/finish',
                        procedure: 'integrations.githubManifestFinish',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubManifestStart: (
                input: IntegrationsGithubManifestStartRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubManifestStartResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/integrations/github-apps/manifest/start',
                        procedure: 'integrations.githubManifestStart',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubTokenCreate: (
                input: IntegrationsGithubTokenCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubTokenCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/github-apps/token',
                        procedure: 'integrations.githubTokenCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubAppDelete: (
                input: IntegrationsGithubAppDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubAppDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/integrations/github-apps/{id}',
                        procedure: 'integrations.githubAppDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            githubAppUpdate: (
                input: IntegrationsGithubAppUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubAppUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/integrations/github-apps/{id}',
                        procedure: 'integrations.githubAppUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            githubAppCheck: (
                input: IntegrationsGithubAppCheckRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubAppCheckResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/github-apps/{id}/check',
                        procedure: 'integrations.githubAppCheck',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            githubRepos: (
                input: IntegrationsGithubReposRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubReposResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/github-apps/{id}/repos',
                        procedure: 'integrations.githubRepos',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            githubBranches: (
                input: IntegrationsGithubBranchesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubBranchesResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/integrations/github-apps/{id}/repos/{owner}/{repo}/branches',
                        procedure: 'integrations.githubBranches',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            githubDetect: (
                input: IntegrationsGithubDetectRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGithubDetectResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/integrations/github-apps/{id}/repos/{owner}/{repo}/detect',
                        procedure: 'integrations.githubDetect',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            gitlabAccountCreate: (
                input: IntegrationsGitlabAccountCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGitlabAccountCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/gitlab-accounts',
                        procedure: 'integrations.gitlabAccountCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            gitlabAccountDelete: (
                input: IntegrationsGitlabAccountDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGitlabAccountDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/integrations/gitlab-accounts/{id}',
                        procedure: 'integrations.gitlabAccountDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            gitlabAccountUpdate: (
                input: IntegrationsGitlabAccountUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsGitlabAccountUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/integrations/gitlab-accounts/{id}',
                        procedure: 'integrations.gitlabAccountUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            push: (options?: GeneratedCallOptions) =>
                this.request<IntegrationsPushResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/push',
                        procedure: 'integrations.push',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            pushSubscribe: (
                input: IntegrationsPushSubscribeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsPushSubscribeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/push/subscribe',
                        procedure: 'integrations.pushSubscribe',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pushTest: (
                input: IntegrationsPushTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsPushTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/push/test',
                        procedure: 'integrations.pushTest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pushUnsubscribe: (
                input: IntegrationsPushUnsubscribeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<IntegrationsPushUnsubscribeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/integrations/push/unsubscribe',
                        procedure: 'integrations.pushUnsubscribe',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            webhooks: (options?: GeneratedCallOptions) =>
                this.request<IntegrationsWebhooksResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/integrations/webhooks',
                        procedure: 'integrations.webhooks',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.kubernetes = {
            list: (options?: GeneratedCallOptions) =>
                this.request<KubernetesListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/kubernetes/clusters',
                        procedure: 'kubernetes.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: KubernetesCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<KubernetesCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/kubernetes/clusters',
                        procedure: 'kubernetes.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            update: (
                input: KubernetesUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<KubernetesUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/kubernetes/clusters/{clusterId}',
                        procedure: 'kubernetes.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            remove: (
                input: KubernetesRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<KubernetesRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/kubernetes/clusters/{clusterId}',
                        procedure: 'kubernetes.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            probe: (
                input: KubernetesProbeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<KubernetesProbeResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/kubernetes/clusters/{clusterId}/probe',
                        procedure: 'kubernetes.probe',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.logDrains = {
            list: (options?: GeneratedCallOptions) =>
                this.request<LogDrainsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/log-drains',
                        procedure: 'logDrains.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: LogDrainsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogDrainsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/log-drains',
                        procedure: 'logDrains.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deliveries: (
                input?: LogDrainsDeliveriesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogDrainsDeliveriesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/log-drains/deliveries',
                        procedure: 'logDrains.deliveries',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            flush: (
                input?: LogDrainsFlushRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogDrainsFlushResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/log-drains/flush',
                        procedure: 'logDrains.flush',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            status: (options?: GeneratedCallOptions) =>
                this.request<LogDrainsStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/log-drains/status',
                        procedure: 'logDrains.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            delete: (
                input: LogDrainsDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogDrainsDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/log-drains/{id}',
                        procedure: 'logDrains.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: LogDrainsUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogDrainsUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/log-drains/{id}',
                        procedure: 'logDrains.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            test: (
                input: LogDrainsTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogDrainsTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/log-drains/{id}/test',
                        procedure: 'logDrains.test',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.logs = {
            explore: (
                input?: LogsExploreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<LogsExploreResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/logs/explore',
                        procedure: 'logs.explore',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.maintenance = {
            overview: (
                input?: MaintenanceOverviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MaintenanceOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/maintenance/windows',
                        procedure: 'maintenance.overview',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: MaintenanceCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MaintenanceCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/maintenance/windows',
                        procedure: 'maintenance.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.mesh = {
            local: (options?: GeneratedCallOptions) =>
                this.request<MeshLocalResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/mesh/local',
                        procedure: 'mesh.local',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            lookup: (
                input: MeshLookupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MeshLookupResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/mesh/lookup',
                        procedure: 'mesh.lookup',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            peers: (input?: MeshPeersRequest, options?: GeneratedCallOptions) =>
                this.request<MeshPeersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/mesh/peers',
                        procedure: 'mesh.peers',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            topologyStream: (
                input?: MeshTopologyStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<MeshTopologyStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/mesh/topology/stream',
                        procedure: 'mesh.topologyStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            describe: (
                input: MeshDescribeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MeshDescribeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/mesh/describe',
                        procedure: 'mesh.describe',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.metering = {
            get: (input?: MeteringGetRequest, options?: GeneratedCallOptions) =>
                this.request<MeteringGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/metering',
                        procedure: 'metering.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            quotaUpdate: (
                input: MeteringQuotaUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MeteringQuotaUpdateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/metering/quotas/update',
                        procedure: 'metering.quotaUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.metrics = {
            catalog: (options?: GeneratedCallOptions) =>
                this.request<MetricsCatalogResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/metrics/catalog',
                        procedure: 'metrics.catalog',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            dashboards: (options?: GeneratedCallOptions) =>
                this.request<MetricsDashboardsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/metrics/dashboards',
                        procedure: 'metrics.dashboards',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            dashboardCreate: (
                input: MetricsDashboardCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MetricsDashboardCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/platform/metrics/dashboards',
                        procedure: 'metrics.dashboardCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dashboardDelete: (
                input: MetricsDashboardDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MetricsDashboardDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/platform/metrics/dashboards/{id}',
                        procedure: 'metrics.dashboardDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            dashboardUpdate: (
                input: MetricsDashboardUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MetricsDashboardUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/platform/metrics/dashboards/{id}',
                        procedure: 'metrics.dashboardUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            series: (
                input: MetricsSeriesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MetricsSeriesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/metrics/series',
                        procedure: 'metrics.series',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            storeStatus: (options?: GeneratedCallOptions) =>
                this.request<MetricsStoreStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/metrics/store/status',
                        procedure: 'metrics.storeStatus',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            traceSearch: (
                input?: MetricsTraceSearchRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MetricsTraceSearchResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/traces/search',
                        procedure: 'metrics.traceSearch',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            traceStatus: (options?: GeneratedCallOptions) =>
                this.request<MetricsTraceStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/traces/status',
                        procedure: 'metrics.traceStatus',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            traceGet: (
                input: MetricsTraceGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<MetricsTraceGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/traces/{traceId}',
                        procedure: 'metrics.traceGet',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.network = {
            certificates: (options?: GeneratedCallOptions) =>
                this.request<NetworkCertificatesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/certificates',
                        procedure: 'network.certificates',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            certificateAttempts: (
                input?: NetworkCertificateAttemptsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCertificateAttemptsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/certificates/attempts',
                        procedure: 'network.certificateAttempts',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            checkCertificateReachability: (
                input: NetworkCheckCertificateReachabilityRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCheckCertificateReachabilityResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/certificates/check',
                        procedure: 'network.checkCertificateReachability',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            issueCertificate: (
                input: NetworkIssueCertificateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkIssueCertificateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/certificates/issue',
                        procedure: 'network.issueCertificate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            managedCertificates: (options?: GeneratedCallOptions) =>
                this.request<NetworkManagedCertificatesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/certificates/managed',
                        procedure: 'network.managedCertificates',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            assignCertificate: (
                input: NetworkAssignCertificateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkAssignCertificateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/certificates/managed/assign',
                        procedure: 'network.assignCertificate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            certificateAssignments: (options?: GeneratedCallOptions) =>
                this.request<NetworkCertificateAssignmentsResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/network/certificates/managed/assignments',
                        procedure: 'network.certificateAssignments',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            revokeCertificate: (
                input: NetworkRevokeCertificateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRevokeCertificateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/certificates/managed/revoke',
                        procedure: 'network.revokeCertificate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            uploadCertificate: (
                input: NetworkUploadCertificateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkUploadCertificateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/certificates/managed/upload',
                        procedure: 'network.uploadCertificate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            refreshCertificates: (
                input?: NetworkRefreshCertificatesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRefreshCertificatesResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/certificates/refresh',
                        procedure: 'network.refreshCertificates',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            checkHostname: (
                input: NetworkCheckHostnameRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCheckHostnameResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/checks/hostname',
                        procedure: 'network.checkHostname',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            checkLane: (
                input: NetworkCheckLaneRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCheckLaneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/checks/lane',
                        procedure: 'network.checkLane',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            publicIp: (options?: GeneratedCallOptions) =>
                this.request<NetworkPublicIpResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/checks/public-ip',
                        procedure: 'network.publicIp',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            setConsoleVisibility: (
                input: NetworkSetConsoleVisibilityRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkSetConsoleVisibilityResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/console',
                        procedure: 'network.setConsoleVisibility',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dnsProviders: (options?: GeneratedCallOptions) =>
                this.request<NetworkDnsProvidersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/dns/providers',
                        procedure: 'network.dnsProviders',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createDnsProvider: (
                input: NetworkCreateDnsProviderRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCreateDnsProviderResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/providers/create',
                        procedure: 'network.createDnsProvider',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeDnsProvider: (
                input: NetworkRemoveDnsProviderRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRemoveDnsProviderResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/providers/remove',
                        procedure: 'network.removeDnsProvider',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            replaceDnsToken: (
                input: NetworkReplaceDnsTokenRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkReplaceDnsTokenResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/providers/replace-token',
                        procedure: 'network.replaceDnsToken',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            updateDnsProvider: (
                input: NetworkUpdateDnsProviderRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkUpdateDnsProviderResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/providers/update',
                        procedure: 'network.updateDnsProvider',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            verifyDnsProvider: (
                input: NetworkVerifyDnsProviderRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkVerifyDnsProviderResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/providers/verify',
                        procedure: 'network.verifyDnsProvider',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dnsRecords: (
                input: NetworkDnsRecordsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkDnsRecordsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/dns/records',
                        procedure: 'network.dnsRecords',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            dnsRecordCheck: (
                input: NetworkDnsRecordCheckRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkDnsRecordCheckResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/dns/records/check',
                        procedure: 'network.dnsRecordCheck',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createDnsRecord: (
                input: NetworkCreateDnsRecordRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCreateDnsRecordResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/records/create',
                        procedure: 'network.createDnsRecord',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeDnsRecord: (
                input: NetworkRemoveDnsRecordRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRemoveDnsRecordResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/records/remove',
                        procedure: 'network.removeDnsRecord',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            updateDnsRecord: (
                input: NetworkUpdateDnsRecordRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkUpdateDnsRecordResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/dns/records/update',
                        procedure: 'network.updateDnsRecord',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dnsZones: (
                input: NetworkDnsZonesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkDnsZonesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/dns/zones',
                        procedure: 'network.dnsZones',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            dockerNetworks: (options?: GeneratedCallOptions) =>
                this.request<NetworkDockerNetworksResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/docker/networks',
                        procedure: 'network.dockerNetworks',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            connectDockerNetwork: (
                input: NetworkConnectDockerNetworkRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkConnectDockerNetworkResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/docker/networks/connect',
                        procedure: 'network.connectDockerNetwork',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            createDockerNetwork: (
                input: NetworkCreateDockerNetworkRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCreateDockerNetworkResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/docker/networks/create',
                        procedure: 'network.createDockerNetwork',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            disconnectDockerNetwork: (
                input: NetworkDisconnectDockerNetworkRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkDisconnectDockerNetworkResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/docker/networks/disconnect',
                        procedure: 'network.disconnectDockerNetwork',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeDockerNetwork: (
                input: NetworkRemoveDockerNetworkRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRemoveDockerNetworkResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/docker/networks/remove',
                        procedure: 'network.removeDockerNetwork',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            inspectDomain: (
                input: NetworkInspectDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkInspectDomainResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/domain',
                        procedure: 'network.inspectDomain',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            prepareDomain: (
                input: NetworkPrepareDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkPrepareDomainResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/domain/prepare',
                        procedure: 'network.prepareDomain',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            setPrivateLane: (
                input: NetworkSetPrivateLaneRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkSetPrivateLaneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/lanes/private',
                        procedure: 'network.setPrivateLane',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            pausePublicLane: (
                input?: NetworkPausePublicLaneRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkPausePublicLaneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/lanes/public/pause',
                        procedure: 'network.pausePublicLane',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            resumePublicLane: (
                input?: NetworkResumePublicLaneRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkResumePublicLaneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/lanes/public/resume',
                        procedure: 'network.resumePublicLane',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            servePublicLane: (
                input: NetworkServePublicLaneRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkServePublicLaneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/lanes/public/serve',
                        procedure: 'network.servePublicLane',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            teardownPublicLane: (
                input?: NetworkTeardownPublicLaneRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkTeardownPublicLaneResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/lanes/public/teardown',
                        procedure: 'network.teardownPublicLane',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            overview: (options?: GeneratedCallOptions) =>
                this.request<NetworkOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/overview',
                        procedure: 'network.overview',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            reachability: (options?: GeneratedCallOptions) =>
                this.request<NetworkReachabilityResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/reachability',
                        procedure: 'network.reachability',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            setReachabilityConfig: (
                input: NetworkSetReachabilityConfigRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkSetReachabilityConfigResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/reachability/config',
                        procedure: 'network.setReachabilityConfig',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            probeReachability: (
                input?: NetworkProbeReachabilityRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkProbeReachabilityResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/reachability/probe',
                        procedure: 'network.probeReachability',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            swarmData: (options?: GeneratedCallOptions) =>
                this.request<NetworkSwarmDataResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/swarm/data',
                        procedure: 'network.swarmData',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createSwarmData: (
                input: NetworkCreateSwarmDataRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCreateSwarmDataResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/swarm/data/create',
                        procedure: 'network.createSwarmData',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            mountSwarmData: (
                input: NetworkMountSwarmDataRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkMountSwarmDataResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/swarm/data/mount',
                        procedure: 'network.mountSwarmData',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeSwarmData: (
                input: NetworkRemoveSwarmDataRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRemoveSwarmDataResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/swarm/data/remove',
                        procedure: 'network.removeSwarmData',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rotateSwarmData: (
                input: NetworkRotateSwarmDataRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRotateSwarmDataResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/swarm/data/rotate',
                        procedure: 'network.rotateSwarmData',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            unmountSwarmData: (
                input: NetworkUnmountSwarmDataRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkUnmountSwarmDataResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/swarm/data/unmount',
                        procedure: 'network.unmountSwarmData',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            tlsSettings: (options?: GeneratedCallOptions) =>
                this.request<NetworkTlsSettingsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/tls/settings',
                        procedure: 'network.tlsSettings',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updateTlsSettings: (
                input: NetworkUpdateTlsSettingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkUpdateTlsSettingsResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/tls/settings',
                        procedure: 'network.updateTlsSettings',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            tunnels: (options?: GeneratedCallOptions) =>
                this.request<NetworkTunnelsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/tunnels',
                        procedure: 'network.tunnels',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createTunnel: (
                input: NetworkCreateTunnelRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkCreateTunnelResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/tunnels/create',
                        procedure: 'network.createTunnel',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            tunnelDetail: (
                input: NetworkTunnelDetailRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkTunnelDetailResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/network/tunnels/detail',
                        procedure: 'network.tunnelDetail',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            removeTunnel: (
                input: NetworkRemoveTunnelRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NetworkRemoveTunnelResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/network/tunnels/remove',
                        procedure: 'network.removeTunnel',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.notifications = {
            acks: (options?: GeneratedCallOptions) =>
                this.request<NotificationsAcksResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/notifications/acks',
                        procedure: 'notifications.acks',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            acknowledge: (
                input: NotificationsAcknowledgeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NotificationsAcknowledgeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/notifications/acks/{id}/acknowledge',
                        procedure: 'notifications.acknowledge',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            digests: (options?: GeneratedCallOptions) =>
                this.request<NotificationsDigestsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/notifications/digests',
                        procedure: 'notifications.digests',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            digestFlush: (
                input: NotificationsDigestFlushRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NotificationsDigestFlushResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/notifications/digests/flush',
                        procedure: 'notifications.digestFlush',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            preferences: (options?: GeneratedCallOptions) =>
                this.request<NotificationsPreferencesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/notifications/preferences',
                        procedure: 'notifications.preferences',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updatePreferences: (
                input: NotificationsUpdatePreferencesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NotificationsUpdatePreferencesResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/notifications/preferences',
                        procedure: 'notifications.updatePreferences',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            routes: (options?: GeneratedCallOptions) =>
                this.request<NotificationsRoutesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/notifications/routes',
                        procedure: 'notifications.routes',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            routeCreate: (
                input: NotificationsRouteCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NotificationsRouteCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/notifications/routes',
                        procedure: 'notifications.routeCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            routeDelete: (
                input: NotificationsRouteDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NotificationsRouteDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/notifications/routes/{id}',
                        procedure: 'notifications.routeDelete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            routeUpdate: (
                input: NotificationsRouteUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<NotificationsRouteUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/notifications/routes/{id}',
                        procedure: 'notifications.routeUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.onboarding = {
            dismissGuide: (
                input: OnboardingDismissGuideRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnboardingDismissGuideResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/onboarding/dismiss-guide',
                        procedure: 'onboarding.dismissGuide',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            runGuidedStep: (
                input: OnboardingRunGuidedStepRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnboardingRunGuidedStepResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/onboarding/guided-steps',
                        procedure: 'onboarding.runGuidedStep',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            runHealthSweep: (
                input: OnboardingRunHealthSweepRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnboardingRunHealthSweepResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/onboarding/health-sweep',
                        procedure: 'onboarding.runHealthSweep',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            state: (options?: GeneratedCallOptions) =>
                this.request<OnboardingStateResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/onboarding/state',
                        procedure: 'onboarding.state',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.onCall = {
            overview: (options?: GeneratedCallOptions) =>
                this.request<OnCallOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/on-call',
                        procedure: 'onCall.overview',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createOverride: (
                input: OnCallCreateOverrideRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallCreateOverrideResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/on-call/overrides',
                        procedure: 'onCall.createOverride',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteOverride: (
                input: OnCallDeleteOverrideRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallDeleteOverrideResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/on-call/overrides/{id}',
                        procedure: 'onCall.deleteOverride',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createPolicy: (
                input: OnCallCreatePolicyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallCreatePolicyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/on-call/policies',
                        procedure: 'onCall.createPolicy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deletePolicy: (
                input: OnCallDeletePolicyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallDeletePolicyResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/on-call/policies/{id}',
                        procedure: 'onCall.deletePolicy',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updatePolicy: (
                input: OnCallUpdatePolicyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallUpdatePolicyResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/on-call/policies/{id}',
                        procedure: 'onCall.updatePolicy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            createSchedule: (
                input: OnCallCreateScheduleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallCreateScheduleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/on-call/schedules',
                        procedure: 'onCall.createSchedule',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteSchedule: (
                input: OnCallDeleteScheduleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallDeleteScheduleResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/on-call/schedules/{id}',
                        procedure: 'onCall.deleteSchedule',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateSchedule: (
                input: OnCallUpdateScheduleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OnCallUpdateScheduleResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/on-call/schedules/{id}',
                        procedure: 'onCall.updateSchedule',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.organizations = {
            list: (options?: GeneratedCallOptions) =>
                this.request<OrganizationsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/organizations',
                        procedure: 'organizations.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: OrganizationsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/organizations',
                        procedure: 'organizations.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            context: (options?: GeneratedCallOptions) =>
                this.request<OrganizationsContextResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/organizations/context',
                        procedure: 'organizations.context',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            invitationAccept: (
                input: OrganizationsInvitationAcceptRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationAcceptResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/organizations/invitations/accept',
                        procedure: 'organizations.invitationAccept',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            invitationDecline: (
                input: OrganizationsInvitationDeclineRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationDeclineResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/organizations/invitations/decline',
                        procedure: 'organizations.invitationDecline',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            invitationPreview: (
                input: OrganizationsInvitationPreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationPreviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/organizations/invitations/preview/{token}',
                        procedure: 'organizations.invitationPreview',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            remove: (
                input: OrganizationsRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/organizations/{organizationId}',
                        procedure: 'organizations.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: OrganizationsUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/organizations/{organizationId}',
                        procedure: 'organizations.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            effectiveAccess: (
                input: OrganizationsEffectiveAccessRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsEffectiveAccessResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/organizations/{organizationId}/effective-access',
                        procedure: 'organizations.effectiveAccess',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            invitations: (
                input: OrganizationsInvitationsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationsResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/organizations/{organizationId}/invitations',
                        procedure: 'organizations.invitations',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            invitationCreate: (
                input: OrganizationsInvitationCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/organizations/{organizationId}/invitations',
                        procedure: 'organizations.invitationCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            invitationRevoke: (
                input: OrganizationsInvitationRevokeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationRevokeResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/organizations/{organizationId}/invitations/{invitationId}',
                        procedure: 'organizations.invitationRevoke',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            invitationResend: (
                input: OrganizationsInvitationResendRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsInvitationResendResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/organizations/{organizationId}/invitations/{invitationId}/resend',
                        procedure: 'organizations.invitationResend',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            members: (
                input: OrganizationsMembersRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsMembersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/organizations/{organizationId}/members',
                        procedure: 'organizations.members',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            memberRemove: (
                input: OrganizationsMemberRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsMemberRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/organizations/{organizationId}/members/{userId}',
                        procedure: 'organizations.memberRemove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            memberSetRole: (
                input: OrganizationsMemberSetRoleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsMemberSetRoleResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate:
                            '/organizations/{organizationId}/members/{userId}',
                        procedure: 'organizations.memberSetRole',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            roleBindings: (
                input: OrganizationsRoleBindingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsRoleBindingsResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/organizations/{organizationId}/role-bindings',
                        procedure: 'organizations.roleBindings',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            roleBindingCreate: (
                input: OrganizationsRoleBindingCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsRoleBindingCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/organizations/{organizationId}/role-bindings',
                        procedure: 'organizations.roleBindingCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            roleBindingRemove: (
                input: OrganizationsRoleBindingRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsRoleBindingRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/organizations/{organizationId}/role-bindings/{bindingId}',
                        procedure: 'organizations.roleBindingRemove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            transferOwnership: (
                input: OrganizationsTransferOwnershipRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<OrganizationsTransferOwnershipResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/organizations/{organizationId}/transfer',
                        procedure: 'organizations.transferOwnership',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.platform = {
            health: (options?: GeneratedCallOptions) =>
                this.request<PlatformHealthResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/health/platform',
                        procedure: 'platform.health',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            summary: (options?: GeneratedCallOptions) =>
                this.request<PlatformSummaryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/platform/metrics/summary',
                        procedure: 'platform.summary',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.previews = {
            connections: {
                list: (options?: GeneratedCallOptions) =>
                    this.request<PreviewsConnectionsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/previews/connections',
                            procedure: 'previews.connections.list',
                            hasBody: false,
                        },
                        undefined,
                        options
                    ),
                create: (
                    input: PreviewsConnectionsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/previews/connections',
                            procedure: 'previews.connections.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: PreviewsConnectionsGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/previews/connections/{id}',
                            procedure: 'previews.connections.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: PreviewsConnectionsUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsUpdateResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate: '/previews/connections/{id}',
                            procedure: 'previews.connections.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                branches: (
                    input: PreviewsConnectionsBranchesRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsBranchesResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/previews/connections/{id}/branches/{owner}/{repository}',
                            procedure: 'previews.connections.branches',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                probe: (
                    input: PreviewsConnectionsProbeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsProbeResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/previews/connections/{id}/probe',
                            procedure: 'previews.connections.probe',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: PreviewsConnectionsRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsRemoveResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/previews/connections/{id}/remove',
                            procedure: 'previews.connections.remove',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                repositories: (
                    input: PreviewsConnectionsRepositoriesRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsRepositoriesResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/previews/connections/{id}/repositories',
                            procedure: 'previews.connections.repositories',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                registerWebhook: (
                    input: PreviewsConnectionsRegisterWebhookRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<PreviewsConnectionsRegisterWebhookResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/previews/connections/{id}/webhooks',
                            procedure: 'previews.connections.registerWebhook',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input?: PreviewsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews',
                        procedure: 'previews.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            dependencyBindings: (
                input: PreviewsDependencyBindingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsDependencyBindingsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/bindings/dependencies',
                        procedure: 'previews.dependencyBindings',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upsertDependencyBinding: (
                input: PreviewsUpsertDependencyBindingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsUpsertDependencyBindingResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/bindings/dependencies',
                        procedure: 'previews.upsertDependencyBinding',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeDependencyBinding: (
                input: PreviewsRemoveDependencyBindingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRemoveDependencyBindingResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/previews/bindings/dependencies/{id}/remove',
                        procedure: 'previews.removeDependencyBinding',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            protectionBindings: (
                input: PreviewsProtectionBindingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsProtectionBindingsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/bindings/protection',
                        procedure: 'previews.protectionBindings',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upsertProtectionBinding: (
                input: PreviewsUpsertProtectionBindingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsUpsertProtectionBindingResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/bindings/protection',
                        procedure: 'previews.upsertProtectionBinding',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeProtectionBinding: (
                input: PreviewsRemoveProtectionBindingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRemoveProtectionBindingResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/previews/bindings/protection/{id}/remove',
                        procedure: 'previews.removeProtectionBinding',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            secretBindings: (
                input: PreviewsSecretBindingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsSecretBindingsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/bindings/secrets',
                        procedure: 'previews.secretBindings',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upsertSecretBinding: (
                input: PreviewsUpsertSecretBindingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsUpsertSecretBindingResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/bindings/secrets',
                        procedure: 'previews.upsertSecretBinding',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeSecretBinding: (
                input: PreviewsRemoveSecretBindingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRemoveSecretBindingResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/bindings/secrets/{id}/remove',
                        procedure: 'previews.removeSecretBinding',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            approvals: (
                input?: PreviewsApprovalsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsApprovalsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/queue/approvals',
                        procedure: 'previews.approvals',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            approve: (
                input: PreviewsApproveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsApproveResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/previews/queue/approvals/{approvalId}/approve',
                        procedure: 'previews.approve',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            reject: (
                input: PreviewsRejectRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRejectResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/previews/queue/approvals/{approvalId}/reject',
                        procedure: 'previews.reject',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            trigger: (
                input: PreviewsTriggerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsTriggerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/trigger/manual',
                        procedure: 'previews.trigger',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: PreviewsGetRequest, options?: GeneratedCallOptions) =>
                this.request<PreviewsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/{id}',
                        procedure: 'previews.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            access: (
                input: PreviewsAccessRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsAccessResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/{id}/access',
                        procedure: 'previews.access',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            actions: (
                input: PreviewsActionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsActionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/previews/{id}/actions',
                        procedure: 'previews.actions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            extend: (
                input: PreviewsExtendRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsExtendResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/{id}/extend',
                        procedure: 'previews.extend',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            redeploy: (
                input: PreviewsRedeployRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRedeployResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/{id}/redeploy',
                        procedure: 'previews.redeploy',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            remove: (
                input: PreviewsRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRemoveResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/{id}/remove',
                        procedure: 'previews.remove',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            retry: (
                input: PreviewsRetryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<PreviewsRetryResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/previews/{id}/retry',
                        procedure: 'previews.retry',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.projects = {
            invitations: {
                preview: (
                    input: ProjectsInvitationsPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsInvitationsPreviewResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/projects/invitations/{token}',
                            procedure: 'projects.invitations.preview',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                accept: (
                    input: ProjectsInvitationsAcceptRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsInvitationsAcceptResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/invitations/{token}/accept',
                            procedure: 'projects.invitations.accept',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                list: (
                    input: ProjectsInvitationsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsInvitationsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/projects/{projectId}/invitations',
                            procedure: 'projects.invitations.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: ProjectsInvitationsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsInvitationsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/projects/{projectId}/invitations',
                            procedure: 'projects.invitations.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: ProjectsInvitationsRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsInvitationsRevokeResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/projects/{projectId}/invitations/{invitationId}',
                            procedure: 'projects.invitations.revoke',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            members: {
                list: (
                    input: ProjectsMembersListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsMembersListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/projects/{projectId}/members',
                            procedure: 'projects.members.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            ownership: {
                accept: (
                    input: ProjectsOwnershipAcceptRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsOwnershipAcceptResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/transfers/{transferId}/accept',
                            procedure: 'projects.ownership.accept',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                decline: (
                    input: ProjectsOwnershipDeclineRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsOwnershipDeclineResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/transfers/{transferId}/decline',
                            procedure: 'projects.ownership.decline',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                get: (
                    input: ProjectsOwnershipGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsOwnershipGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/projects/{projectId}/transfer',
                            procedure: 'projects.ownership.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                offer: (
                    input: ProjectsOwnershipOfferRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsOwnershipOfferResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/projects/{projectId}/transfer',
                            procedure: 'projects.ownership.offer',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                cancel: (
                    input: ProjectsOwnershipCancelRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsOwnershipCancelResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/projects/{projectId}/transfer',
                            procedure: 'projects.ownership.cancel',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                preview: (
                    input: ProjectsOwnershipPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsOwnershipPreviewResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/projects/{projectId}/transfer/preview',
                            procedure: 'projects.ownership.preview',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            resourceConfig: {
                read: (
                    input: ProjectsResourceConfigReadRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsResourceConfigReadResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/projects/{projectId}/config/resource',
                            procedure: 'projects.resourceConfig.read',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: ProjectsResourceConfigUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsResourceConfigUpdateResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate:
                                '/projects/{projectId}/config/resource',
                            procedure: 'projects.resourceConfig.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            transfer: {
                moveGroup: (
                    input: ProjectsTransferMoveGroupRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsTransferMoveGroupResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/transfer/groups/{groupId}/move',
                            procedure: 'projects.transfer.moveGroup',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                import: (
                    input: ProjectsTransferImportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsTransferImportResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/projects/transfer/import',
                            procedure: 'projects.transfer.import',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                previewImport: (
                    input: ProjectsTransferPreviewImportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsTransferPreviewImportResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/projects/transfer/import/preview',
                            procedure: 'projects.transfer.previewImport',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                moveService: (
                    input: ProjectsTransferMoveServiceRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsTransferMoveServiceResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/transfer/services/{serviceId}/move',
                            procedure: 'projects.transfer.moveService',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                clone: (
                    input: ProjectsTransferCloneRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsTransferCloneResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/projects/{projectId}/transfer/clone',
                            procedure: 'projects.transfer.clone',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                export: (
                    input: ProjectsTransferExportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ProjectsTransferExportResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/projects/{projectId}/transfer/export',
                            procedure: 'projects.transfer.export',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input?: ProjectsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/projects',
                        procedure: 'projects.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: ProjectsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/projects',
                        procedure: 'projects.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: ProjectsGetRequest, options?: GeneratedCallOptions) =>
                this.request<ProjectsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/projects/{projectId}',
                        procedure: 'projects.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            archive: (
                input: ProjectsArchiveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsArchiveResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/projects/{projectId}/archive',
                        procedure: 'projects.archive',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            addDomain: (
                input: ProjectsAddDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsAddDomainResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/projects/{projectId}/domains',
                        procedure: 'projects.addDomain',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeDomain: (
                input: ProjectsRemoveDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsRemoveDomainResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/projects/{projectId}/domains/{domainId}',
                        procedure: 'projects.removeDomain',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            verifyDomain: (
                input: ProjectsVerifyDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsVerifyDomainResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/projects/{projectId}/domains/{domainId}/verify',
                        procedure: 'projects.verifyDomain',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restore: (
                input: ProjectsRestoreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProjectsRestoreResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/projects/{projectId}/restore',
                        procedure: 'projects.restore',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.provisioning = {
            overview: (options?: GeneratedCallOptions) =>
                this.request<ProvisioningOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/provision',
                        procedure: 'provisioning.overview',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createAccount: (
                input: ProvisioningCreateAccountRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningCreateAccountResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/accounts',
                        procedure: 'provisioning.createAccount',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteAccount: (
                input: ProvisioningDeleteAccountRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningDeleteAccountResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/accounts/delete',
                        procedure: 'provisioning.deleteAccount',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            updateAccount: (
                input: ProvisioningUpdateAccountRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningUpdateAccountResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/accounts/update',
                        procedure: 'provisioning.updateAccount',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            validateAccount: (
                input: ProvisioningValidateAccountRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningValidateAccountResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/accounts/validate',
                        procedure: 'provisioning.validateAccount',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            accountValidations: (
                input: ProvisioningAccountValidationsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningAccountValidationsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/provision/accounts/validations',
                        procedure: 'provisioning.accountValidations',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            options: (
                input: ProvisioningOptionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningOptionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/fleet/provision/options',
                        procedure: 'provisioning.options',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createServer: (
                input: ProvisioningCreateServerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningCreateServerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/servers',
                        procedure: 'provisioning.createServer',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            adoptServer: (
                input: ProvisioningAdoptServerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningAdoptServerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/servers/adopt',
                        procedure: 'provisioning.adoptServer',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            destroyServer: (
                input: ProvisioningDestroyServerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningDestroyServerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/servers/destroy',
                        procedure: 'provisioning.destroyServer',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            reconcile: (
                input: ProvisioningReconcileRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ProvisioningReconcileResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/fleet/provision/servers/reconcile',
                        procedure: 'provisioning.reconcile',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.registries = {
            list: (options?: GeneratedCallOptions) =>
                this.request<RegistriesListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries',
                        procedure: 'registries.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: RegistriesCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/registries',
                        procedure: 'registries.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            embeddedStatus: (options?: GeneratedCallOptions) =>
                this.request<RegistriesEmbeddedStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries/embedded',
                        procedure: 'registries.embeddedStatus',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            embeddedDisable: (
                input: RegistriesEmbeddedDisableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesEmbeddedDisableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/registries/embedded/disable',
                        procedure: 'registries.embeddedDisable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            embeddedEnable: (
                input: RegistriesEmbeddedEnableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesEmbeddedEnableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/registries/embedded/enable',
                        procedure: 'registries.embeddedEnable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            embeddedRotate: (
                input: RegistriesEmbeddedRotateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesEmbeddedRotateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/registries/embedded/rotate',
                        procedure: 'registries.embeddedRotate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            embeddedTest: (
                input: RegistriesEmbeddedTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesEmbeddedTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/registries/embedded/test',
                        procedure: 'registries.embeddedTest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            manifest: (
                input: RegistriesManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesManifestResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries/manifest',
                        procedure: 'registries.manifest',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            repositories: (
                input: RegistriesRepositoriesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesRepositoriesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries/repositories',
                        procedure: 'registries.repositories',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            tags: (
                input: RegistriesTagsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesTagsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries/tags',
                        procedure: 'registries.tags',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            remove: (
                input: RegistriesRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/settings/registries/{id}',
                        procedure: 'registries.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: RegistriesUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/settings/registries/{id}',
                        procedure: 'registries.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            check: (
                input: RegistriesCheckRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesCheckResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries/{id}/check',
                        procedure: 'registries.check',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            dependants: (
                input: RegistriesDependantsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RegistriesDependantsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/registries/{id}/dependants',
                        procedure: 'registries.dependants',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.releases = {
            policy: {
                read: (
                    input: ReleasesPolicyReadRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ReleasesPolicyReadResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/releases/policy/{projectId}/{serviceId}',
                            procedure: 'releases.policy.read',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                write: (
                    input: ReleasesPolicyWriteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ReleasesPolicyWriteResponse>(
                        {
                            method: 'PUT',
                            pathTemplate:
                                '/releases/policy/{projectId}/{serviceId}',
                            procedure: 'releases.policy.write',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            listSets: (
                input?: ReleasesListSetsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesListSetsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/release-sets',
                        procedure: 'releases.listSets',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createSet: (
                input: ReleasesCreateSetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesCreateSetResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/release-sets',
                        procedure: 'releases.createSet',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            getSet: (
                input: ReleasesGetSetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesGetSetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/release-sets/{releaseSetId}',
                        procedure: 'releases.getSet',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            rollbackSet: (
                input: ReleasesRollbackSetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRollbackSetResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/release-sets/{releaseSetId}/rollback',
                        procedure: 'releases.rollbackSet',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            list: (
                input?: ReleasesListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases',
                        procedure: 'releases.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            trigger: (
                input: ReleasesTriggerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesTriggerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases',
                        procedure: 'releases.trigger',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            approvals: (options?: GeneratedCallOptions) =>
                this.request<ReleasesApprovalsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/approvals',
                        procedure: 'releases.approvals',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            dryRun: (
                input: ReleasesDryRunRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesDryRunResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/dry-run',
                        procedure: 'releases.dryRun',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            insights: (
                input?: ReleasesInsightsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesInsightsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/insights',
                        procedure: 'releases.insights',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            insightsCsv: (
                input?: ReleasesInsightsCsvRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesInsightsCsvResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/insights/csv',
                        procedure: 'releases.insightsCsv',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            previews: (
                input?: ReleasesPreviewsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesPreviewsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/previews',
                        procedure: 'releases.previews',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            previewDestroy: (
                input: ReleasesPreviewDestroyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesPreviewDestroyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/previews/{id}/destroy',
                        procedure: 'releases.previewDestroy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            previewExtend: (
                input: ReleasesPreviewExtendRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesPreviewExtendResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/previews/{id}/extend',
                        procedure: 'releases.previewExtend',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            queueSnapshot: (
                input?: ReleasesQueueSnapshotRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesQueueSnapshotResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/queue',
                        procedure: 'releases.queueSnapshot',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            queueDeadLetters: (
                input?: ReleasesQueueDeadLettersRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesQueueDeadLettersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/queue/dead-letters',
                        procedure: 'releases.queueDeadLetters',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            queueReplayDeadLetter: (
                input: ReleasesQueueReplayDeadLetterRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesQueueReplayDeadLetterResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/releases/queue/dead-letters/{deadLetterJobId}/replay',
                        procedure: 'releases.queueReplayDeadLetter',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            queueUpdateRetryPolicy: (
                input: ReleasesQueueUpdateRetryPolicyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesQueueUpdateRetryPolicyResponse>(
                    {
                        method: 'PUT',
                        pathTemplate:
                            '/releases/queue/retry-policies/{policyId}',
                        procedure: 'releases.queueUpdateRetryPolicy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: ReleasesGetRequest, options?: GeneratedCallOptions) =>
                this.request<ReleasesGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}',
                        procedure: 'releases.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            actionCentre: (
                input: ReleasesActionCentreRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesActionCentreResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/actions',
                        procedure: 'releases.actionCentre',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            approve: (
                input: ReleasesApproveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesApproveResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/approve',
                        procedure: 'releases.approve',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            breakGlass: (
                input: ReleasesBreakGlassRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesBreakGlassResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/break-glass',
                        procedure: 'releases.breakGlass',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            canary: (
                input: ReleasesCanaryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesCanaryResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/canary',
                        procedure: 'releases.canary',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            cancel: (
                input: ReleasesCancelRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesCancelResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/cancel',
                        procedure: 'releases.cancel',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            timelineCompare: (
                input: ReleasesTimelineCompareRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesTimelineCompareResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/compare/{otherId}',
                        procedure: 'releases.timelineCompare',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            diagnose: (
                input: ReleasesDiagnoseRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesDiagnoseResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/diagnosis',
                        procedure: 'releases.diagnose',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            logs: (
                input: ReleasesLogsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesLogsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/logs',
                        procedure: 'releases.logs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            logsDownload: (
                input: ReleasesLogsDownloadRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesLogsDownloadResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/logs/download',
                        procedure: 'releases.logsDownload',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            passport: (
                input: ReleasesPassportRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesPassportResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/passport',
                        procedure: 'releases.passport',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            probe: (
                input: ReleasesProbeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesProbeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/probe-health',
                        procedure: 'releases.probe',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            promote: (
                input: ReleasesPromoteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesPromoteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/promote',
                        procedure: 'releases.promote',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            redeployPlan: (
                input: ReleasesRedeployPlanRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRedeployPlanResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/redeploy',
                        procedure: 'releases.redeployPlan',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            redeploy: (
                input: ReleasesRedeployRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRedeployResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/redeploy',
                        procedure: 'releases.redeploy',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            reject: (
                input: ReleasesRejectRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRejectResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/reject',
                        procedure: 'releases.reject',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            replay: (
                input: ReleasesReplayRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesReplayResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/replay',
                        procedure: 'releases.replay',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            retry: (
                input: ReleasesRetryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRetryResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/retry',
                        procedure: 'releases.retry',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            rollback: (
                input: ReleasesRollbackRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRollbackResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/run/{id}/rollback',
                        procedure: 'releases.rollback',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rollbackFromManifest: (
                input: ReleasesRollbackFromManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesRollbackFromManifestResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/releases/run/{id}/rollback-from-manifest',
                        procedure: 'releases.rollbackFromManifest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            timeline: (
                input: ReleasesTimelineRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesTimelineResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/run/{id}/timeline',
                        procedure: 'releases.timeline',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            scaleApply: (
                input: ReleasesScaleApplyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesScaleApplyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/releases/service/{serviceId}/scale',
                        procedure: 'releases.scaleApply',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            scalePreview: (
                input: ReleasesScalePreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ReleasesScalePreviewResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/releases/service/{serviceId}/scale-preview',
                        procedure: 'releases.scalePreview',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            logStream: (
                input: ReleasesLogStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<ReleasesLogStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/releases/{id}/logs/stream',
                        procedure: 'releases.logStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.requests = {
            get: (input?: RequestsGetRequest, options?: GeneratedCallOptions) =>
                this.request<RequestsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/requests',
                        procedure: 'requests.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            stream: (
                input?: RequestsStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<RequestsStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/requests/stream',
                        procedure: 'requests.stream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            detail: (
                input: RequestsDetailRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RequestsDetailResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/requests/{id}',
                        procedure: 'requests.detail',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.runbooks = {
            list: (
                input?: RunbooksListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runbooks',
                        procedure: 'runbooks.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: RunbooksCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/runbooks',
                        procedure: 'runbooks.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: RunbooksGetRequest, options?: GeneratedCallOptions) =>
                this.request<RunbooksGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runbooks/{id}',
                        procedure: 'runbooks.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (
                input: RunbooksDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/runbooks/{id}',
                        procedure: 'runbooks.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: RunbooksUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/runbooks/{id}',
                        procedure: 'runbooks.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            listActions: (
                input: RunbooksListActionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksListActionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runbooks/{id}/actions',
                        procedure: 'runbooks.listActions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            replaceActions: (
                input: RunbooksReplaceActionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksReplaceActionsResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/runbooks/{id}/actions',
                        procedure: 'runbooks.replaceActions',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            trigger: (
                input: RunbooksTriggerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksTriggerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/runbooks/{id}/run',
                        procedure: 'runbooks.trigger',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            listRuns: (
                input: RunbooksListRunsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksListRunsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runbooks/{id}/runs',
                        procedure: 'runbooks.listRuns',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            getRun: (
                input: RunbooksGetRunRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksGetRunResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runbooks/{id}/runs/{runId}',
                        procedure: 'runbooks.getRun',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            approve: (
                input: RunbooksApproveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksApproveResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/runbooks/{id}/runs/{runId}/approve',
                        procedure: 'runbooks.approve',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            cancel: (
                input: RunbooksCancelRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksCancelResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/runbooks/{id}/runs/{runId}/cancel',
                        procedure: 'runbooks.cancel',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            reject: (
                input: RunbooksRejectRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RunbooksRejectResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/runbooks/{id}/runs/{runId}/reject',
                        procedure: 'runbooks.reject',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.runtimeApp = {
            health: {
                history: (
                    input: RuntimeAppHealthHistoryRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppHealthHistoryResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/runtime-app/health/history',
                            procedure: 'runtimeApp.health.history',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            peer: {
                list: (
                    input?: RuntimeAppPeerListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppPeerListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/runtime-app/peer-grants',
                            procedure: 'runtimeApp.peer.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: RuntimeAppPeerCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppPeerCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/runtime-app/peer-grants',
                            procedure: 'runtimeApp.peer.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: RuntimeAppPeerRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppPeerRevokeResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/runtime-app/peer-grants/{id}/revoke',
                            procedure: 'runtimeApp.peer.revoke',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            usage: {
                get: (
                    input?: RuntimeAppUsageGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppUsageGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/runtime-app/usage',
                            procedure: 'runtimeApp.usage.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            workloadCredentials: {
                list: (
                    input?: RuntimeAppWorkloadCredentialsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppWorkloadCredentialsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/runtime-app/workload-credentials',
                            procedure: 'runtimeApp.workloadCredentials.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                inspect: (
                    input: RuntimeAppWorkloadCredentialsInspectRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppWorkloadCredentialsInspectResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/runtime-app/workload-credentials/{credentialId}',
                            procedure: 'runtimeApp.workloadCredentials.inspect',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: RuntimeAppWorkloadCredentialsRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppWorkloadCredentialsRevokeResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/runtime-app/workload-credentials/{credentialId}/revoke',
                            procedure: 'runtimeApp.workloadCredentials.revoke',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                rotate: (
                    input: RuntimeAppWorkloadCredentialsRotateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppWorkloadCredentialsRotateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/runtime-app/workload-credentials/{credentialId}/rotate',
                            procedure: 'runtimeApp.workloadCredentials.rotate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input?: RuntimeAppListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RuntimeAppListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runtime-app/policies',
                        procedure: 'runtimeApp.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: RuntimeAppCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RuntimeAppCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/runtime-app/policies',
                        procedure: 'runtimeApp.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            delete: (
                input: RuntimeAppDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RuntimeAppDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/runtime-app/policies/{id}',
                        procedure: 'runtimeApp.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: RuntimeAppUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RuntimeAppUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/runtime-app/policies/{id}',
                        procedure: 'runtimeApp.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.runtimeAppGovernance = {
            audit: {
                checkpoints: {
                    list: (
                        input?: RuntimeAppGovernanceAuditCheckpointsListRequest,
                        options?: GeneratedCallOptions
                    ) =>
                        this.request<RuntimeAppGovernanceAuditCheckpointsListResponse>(
                            {
                                method: 'GET',
                                pathTemplate:
                                    '/runtime-app/governance/audit/checkpoints',
                                procedure:
                                    'runtimeAppGovernance.audit.checkpoints.list',
                                hasBody: false,
                            },
                            input,
                            options
                        ),
                    create: (
                        input: RuntimeAppGovernanceAuditCheckpointsCreateRequest,
                        options?: GeneratedCallOptions
                    ) =>
                        this.request<RuntimeAppGovernanceAuditCheckpointsCreateResponse>(
                            {
                                method: 'POST',
                                pathTemplate:
                                    '/runtime-app/governance/audit/checkpoints',
                                procedure:
                                    'runtimeAppGovernance.audit.checkpoints.create',
                                hasBody: true,
                            },
                            input,
                            options
                        ),
                },
                retention: {
                    apply: (
                        input: RuntimeAppGovernanceAuditRetentionApplyRequest,
                        options?: GeneratedCallOptions
                    ) =>
                        this.request<RuntimeAppGovernanceAuditRetentionApplyResponse>(
                            {
                                method: 'POST',
                                pathTemplate:
                                    '/runtime-app/governance/audit/retention/apply',
                                procedure:
                                    'runtimeAppGovernance.audit.retention.apply',
                                hasBody: true,
                            },
                            input,
                            options
                        ),
                    policyGet: (
                        input?: RuntimeAppGovernanceAuditRetentionPolicyGetRequest,
                        options?: GeneratedCallOptions
                    ) =>
                        this.request<RuntimeAppGovernanceAuditRetentionPolicyGetResponse>(
                            {
                                method: 'GET',
                                pathTemplate:
                                    '/runtime-app/governance/audit/retention/policy',
                                procedure:
                                    'runtimeAppGovernance.audit.retention.policyGet',
                                hasBody: false,
                            },
                            input,
                            options
                        ),
                    policySet: (
                        input: RuntimeAppGovernanceAuditRetentionPolicySetRequest,
                        options?: GeneratedCallOptions
                    ) =>
                        this.request<RuntimeAppGovernanceAuditRetentionPolicySetResponse>(
                            {
                                method: 'POST',
                                pathTemplate:
                                    '/runtime-app/governance/audit/retention/policy',
                                procedure:
                                    'runtimeAppGovernance.audit.retention.policySet',
                                hasBody: true,
                            },
                            input,
                            options
                        ),
                    stats: (
                        input?: RuntimeAppGovernanceAuditRetentionStatsRequest,
                        options?: GeneratedCallOptions
                    ) =>
                        this.request<RuntimeAppGovernanceAuditRetentionStatsResponse>(
                            {
                                method: 'GET',
                                pathTemplate:
                                    '/runtime-app/governance/audit/retention/stats',
                                procedure:
                                    'runtimeAppGovernance.audit.retention.stats',
                                hasBody: false,
                            },
                            input,
                            options
                        ),
                },
                export: (
                    input: RuntimeAppGovernanceAuditExportRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceAuditExportResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/runtime-app/governance/audit/export',
                            procedure: 'runtimeAppGovernance.audit.export',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                verify: (
                    input: RuntimeAppGovernanceAuditVerifyRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceAuditVerifyResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/runtime-app/governance/audit/verify',
                            procedure: 'runtimeAppGovernance.audit.verify',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            quotaPolicies: {
                list: (
                    input?: RuntimeAppGovernanceQuotaPoliciesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceQuotaPoliciesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/runtime-app/governance/quota-policies',
                            procedure:
                                'runtimeAppGovernance.quotaPolicies.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: RuntimeAppGovernanceQuotaPoliciesCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceQuotaPoliciesCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/runtime-app/governance/quota-policies',
                            procedure:
                                'runtimeAppGovernance.quotaPolicies.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: RuntimeAppGovernanceQuotaPoliciesGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceQuotaPoliciesGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/runtime-app/governance/quota-policies/{id}',
                            procedure: 'runtimeAppGovernance.quotaPolicies.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: RuntimeAppGovernanceQuotaPoliciesDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceQuotaPoliciesDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/runtime-app/governance/quota-policies/{id}',
                            procedure:
                                'runtimeAppGovernance.quotaPolicies.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: RuntimeAppGovernanceQuotaPoliciesUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<RuntimeAppGovernanceQuotaPoliciesUpdateResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate:
                                '/runtime-app/governance/quota-policies/{id}',
                            procedure:
                                'runtimeAppGovernance.quotaPolicies.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            quotaEffective: (
                input?: RuntimeAppGovernanceQuotaEffectiveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<RuntimeAppGovernanceQuotaEffectiveResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/runtime-app/governance/quota-effective',
                        procedure: 'runtimeAppGovernance.quotaEffective',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.savedViews = {
            favouriteList: (options?: GeneratedCallOptions) =>
                this.request<SavedViewsFavouriteListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/favourite-resources',
                        procedure: 'savedViews.favouriteList',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            favouriteCreate: (
                input: SavedViewsFavouriteCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsFavouriteCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/favourite-resources',
                        procedure: 'savedViews.favouriteCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            favouriteToggle: (
                input: SavedViewsFavouriteToggleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsFavouriteToggleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/favourite-resources/toggle',
                        procedure: 'savedViews.favouriteToggle',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            favouriteRemove: (
                input: SavedViewsFavouriteRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsFavouriteRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/favourite-resources/{id}',
                        procedure: 'savedViews.favouriteRemove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            recentList: (
                input?: SavedViewsRecentListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsRecentListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/recent-resources',
                        procedure: 'savedViews.recentList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            recordRecent: (
                input: SavedViewsRecordRecentRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsRecordRecentResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/recent-resources',
                        procedure: 'savedViews.recordRecent',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeRecent: (
                input: SavedViewsRemoveRecentRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsRemoveRecentResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/recent-resources/{id}',
                        procedure: 'savedViews.removeRecent',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            list: (
                input?: SavedViewsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/saved-views',
                        procedure: 'savedViews.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: SavedViewsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/saved-views',
                        procedure: 'savedViews.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            remove: (
                input: SavedViewsRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/saved-views/{id}',
                        procedure: 'savedViews.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: SavedViewsUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SavedViewsUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/saved-views/{id}',
                        procedure: 'savedViews.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.search = {
            get: (input?: SearchGetRequest, options?: GeneratedCallOptions) =>
                this.request<SearchGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/search',
                        procedure: 'search.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.secretRotation = {
            leases: {
                reveal: (
                    input: SecretRotationLeasesRevealRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationLeasesRevealResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/secret-rotation/leases/{leaseId}/reveal',
                            procedure: 'secretRotation.leases.reveal',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            policies: {
                list: (
                    input?: SecretRotationPoliciesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/secret-rotation/policies',
                            procedure: 'secretRotation.policies.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: SecretRotationPoliciesCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/secret-rotation/policies',
                            procedure: 'secretRotation.policies.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: SecretRotationPoliciesGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/secret-rotation/policies/{policyId}',
                            procedure: 'secretRotation.policies.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: SecretRotationPoliciesUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesUpdateResponse>(
                        {
                            method: 'PUT',
                            pathTemplate:
                                '/secret-rotation/policies/{policyId}',
                            procedure: 'secretRotation.policies.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: SecretRotationPoliciesDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/secret-rotation/policies/{policyId}',
                            procedure: 'secretRotation.policies.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                leases: (
                    input: SecretRotationPoliciesLeasesRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesLeasesResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/secret-rotation/policies/{policyId}/leases',
                            procedure: 'secretRotation.policies.leases',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                rotateNow: (
                    input: SecretRotationPoliciesRotateNowRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesRotateNowResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/secret-rotation/policies/{policyId}/rotate-now',
                            procedure: 'secretRotation.policies.rotateNow',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                runs: (
                    input: SecretRotationPoliciesRunsRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretRotationPoliciesRunsResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/secret-rotation/policies/{policyId}/runs',
                            procedure: 'secretRotation.policies.runs',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            health: (options?: GeneratedCallOptions) =>
                this.request<SecretRotationHealthResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/secret-rotation/health',
                        procedure: 'secretRotation.health',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.secretsProviders = {
            platformSecrets: {
                list: (
                    input?: SecretsProvidersPlatformSecretsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets',
                            procedure: 'secretsProviders.platformSecrets.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: SecretsProvidersPlatformSecretsCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets',
                            procedure:
                                'secretsProviders.platformSecrets.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                get: (
                    input: SecretsProvidersPlatformSecretsGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets/{secretId}',
                            procedure: 'secretsProviders.platformSecrets.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: SecretsProvidersPlatformSecretsUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsUpdateResponse>(
                        {
                            method: 'PUT',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets/{secretId}',
                            procedure:
                                'secretsProviders.platformSecrets.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: SecretsProvidersPlatformSecretsDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets/{secretId}',
                            procedure:
                                'secretsProviders.platformSecrets.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                reveal: (
                    input: SecretsProvidersPlatformSecretsRevealRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsRevealResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets/{secretId}/reveal',
                            procedure:
                                'secretsProviders.platformSecrets.reveal',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                rotate: (
                    input: SecretsProvidersPlatformSecretsRotateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsRotateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets/{secretId}/rotate',
                            procedure:
                                'secretsProviders.platformSecrets.rotate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                history: (
                    input: SecretsProvidersPlatformSecretsHistoryRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<SecretsProvidersPlatformSecretsHistoryResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/secrets-providers/platform-secrets/platform-secrets/{secretId}/versions',
                            procedure:
                                'secretsProviders.platformSecrets.history',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            list: (options?: GeneratedCallOptions) =>
                this.request<SecretsProvidersListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/secrets-providers/',
                        procedure: 'secretsProviders.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            get: (
                input: SecretsProvidersGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/secrets-providers/{provider}',
                        procedure: 'secretsProviders.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            upsert: (
                input: SecretsProvidersUpsertRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersUpsertResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/secrets-providers/{provider}',
                        procedure: 'secretsProviders.upsert',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            delete: (
                input: SecretsProvidersDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/secrets-providers/{provider}',
                        procedure: 'secretsProviders.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            keys: (
                input: SecretsProvidersKeysRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersKeysResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/secrets-providers/{provider}/keys',
                        procedure: 'secretsProviders.keys',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rotate: (
                input: SecretsProvidersRotateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersRotateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/secrets-providers/{provider}/rotate',
                        procedure: 'secretsProviders.rotate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            status: (
                input: SecretsProvidersStatusRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/secrets-providers/{provider}/status',
                        procedure: 'secretsProviders.status',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            test: (
                input: SecretsProvidersTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SecretsProvidersTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/secrets-providers/{provider}/test',
                        procedure: 'secretsProviders.test',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.serviceBuild = {
            overview: (
                input: ServiceBuildOverviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/build',
                        procedure: 'serviceBuild.overview',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            save: (
                input: ServiceBuildSaveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildSaveResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/services/{serviceId}/build',
                        procedure: 'serviceBuild.save',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            runs: (
                input: ServiceBuildRunsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildRunsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/build/runs',
                        procedure: 'serviceBuild.runs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            triggers: (
                input: ServiceBuildTriggersRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildTriggersResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/build/triggers',
                        procedure: 'serviceBuild.triggers',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createTrigger: (
                input: ServiceBuildCreateTriggerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildCreateTriggerResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/build/triggers',
                        procedure: 'serviceBuild.createTrigger',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            updateTrigger: (
                input: ServiceBuildUpdateTriggerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildUpdateTriggerResponse>(
                    {
                        method: 'PUT',
                        pathTemplate:
                            '/services/{serviceId}/build/triggers/{triggerId}',
                        procedure: 'serviceBuild.updateTrigger',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteTrigger: (
                input: ServiceBuildDeleteTriggerRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceBuildDeleteTriggerResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/services/{serviceId}/build/triggers/{triggerId}',
                        procedure: 'serviceBuild.deleteTrigger',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.serviceHealth = {
            components: (
                input: ServiceHealthComponentsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceHealthComponentsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/components',
                        procedure: 'serviceHealth.components',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            health: (
                input: ServiceHealthHealthRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceHealthHealthResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/health',
                        procedure: 'serviceHealth.health',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.serviceObservability = {
            logs: (
                input: ServiceObservabilityLogsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceObservabilityLogsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/logs',
                        procedure: 'serviceObservability.logs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            logsHistory: (
                input: ServiceObservabilityLogsHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceObservabilityLogsHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/logs/history',
                        procedure: 'serviceObservability.logsHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            logsStream: (
                input: ServiceObservabilityLogsStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<ServiceObservabilityLogsStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/logs/stream',
                        procedure: 'serviceObservability.logsStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            metrics: (
                input: ServiceObservabilityMetricsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceObservabilityMetricsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/metrics',
                        procedure: 'serviceObservability.metrics',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            metricsHistory: (
                input: ServiceObservabilityMetricsHistoryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceObservabilityMetricsHistoryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/metrics/history',
                        procedure: 'serviceObservability.metricsHistory',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            metricsStream: (
                input: ServiceObservabilityMetricsStreamRequest,
                options?: GeneratedCallOptions
            ) =>
                this.stream<ServiceObservabilityMetricsStreamEvent>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/metrics/stream',
                        procedure: 'serviceObservability.metricsStream',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            traceQuery: (
                input: ServiceObservabilityTraceQueryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceObservabilityTraceQueryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/traces',
                        procedure: 'serviceObservability.traceQuery',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.serviceRuntime = {
            overview: (
                input: ServiceRuntimeOverviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeOverviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/runtime',
                        procedure: 'serviceRuntime.overview',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            save: (
                input: ServiceRuntimeSaveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeSaveResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/services/{serviceId}/runtime',
                        procedure: 'serviceRuntime.save',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            applyEnvironmentChanges: (
                input: ServiceRuntimeApplyEnvironmentChangesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeApplyEnvironmentChangesResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/apply-environment-changes',
                        procedure: 'serviceRuntime.applyEnvironmentChanges',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            checkImageUpdate: (
                input: ServiceRuntimeCheckImageUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeCheckImageUpdateResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/image-auto-update/check',
                        procedure: 'serviceRuntime.checkImageUpdate',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            imageUpdate: (
                input: ServiceRuntimeImageUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeImageUpdateResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/runtime/image-update',
                        procedure: 'serviceRuntime.imageUpdate',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            placement: (
                input: ServiceRuntimePlacementRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimePlacementResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/runtime/placement',
                        procedure: 'serviceRuntime.placement',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            sleepPreview: (
                input: ServiceRuntimeSleepPreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeSleepPreviewResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate:
                            '/services/{serviceId}/runtime/preview/sleep',
                        procedure: 'serviceRuntime.sleepPreview',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            wakePreview: (
                input: ServiceRuntimeWakePreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeWakePreviewResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/preview/wake',
                        procedure: 'serviceRuntime.wakePreview',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            restart: (
                input: ServiceRuntimeRestartRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeRestartResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/runtime/restart',
                        procedure: 'serviceRuntime.restart',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            scale: (
                input: ServiceRuntimeScaleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeScaleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/runtime/scale',
                        procedure: 'serviceRuntime.scale',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            volumes: (
                input: ServiceRuntimeVolumesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeVolumesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/runtime/volumes',
                        procedure: 'serviceRuntime.volumes',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            backups: (
                input: ServiceRuntimeBackupsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeBackupsResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups',
                        procedure: 'serviceRuntime.backups',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createBackup: (
                input: ServiceRuntimeCreateBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeCreateBackupResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups',
                        procedure: 'serviceRuntime.createBackup',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteBackup: (
                input: ServiceRuntimeDeleteBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeDeleteBackupResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups/{backupId}',
                        procedure: 'serviceRuntime.deleteBackup',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            copyBackup: (
                input: ServiceRuntimeCopyBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeCopyBackupResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups/{backupId}/copy',
                        procedure: 'serviceRuntime.copyBackup',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            downloadBackup: (
                input: ServiceRuntimeDownloadBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeDownloadBackupResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups/{backupId}/download',
                        procedure: 'serviceRuntime.downloadBackup',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            drillBackup: (
                input: ServiceRuntimeDrillBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeDrillBackupResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups/{backupId}/drill',
                        procedure: 'serviceRuntime.drillBackup',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restoreBackup: (
                input: ServiceRuntimeRestoreBackupRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServiceRuntimeRestoreBackupResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/runtime/volumes/backups/{backupId}/restore',
                        procedure: 'serviceRuntime.restoreBackup',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.services = {
            composeReview: {
                get: (
                    input: ServicesComposeReviewGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesComposeReviewGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/services/{serviceId}/compose-review',
                            procedure: 'services.composeReview.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                apply: (
                    input: ServicesComposeReviewApplyRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesComposeReviewApplyResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/services/{serviceId}/compose-review/apply',
                            procedure: 'services.composeReview.apply',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                plan: (
                    input: ServicesComposeReviewPlanRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesComposeReviewPlanResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/services/{serviceId}/compose-review/plan',
                            procedure: 'services.composeReview.plan',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            importConfig: {
                apply: (
                    input: ServicesImportConfigApplyRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesImportConfigApplyResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/services/import/apply',
                            procedure: 'services.importConfig.apply',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                live: (
                    input: ServicesImportConfigLiveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesImportConfigLiveResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/services/import/live',
                            procedure: 'services.importConfig.live',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                preview: (
                    input: ServicesImportConfigPreviewRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesImportConfigPreviewResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/services/import/preview',
                            procedure: 'services.importConfig.preview',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            schedules: {
                list: (
                    input: ServicesSchedulesListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesListResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/services/{serviceId}/schedules',
                            procedure: 'services.schedules.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                create: (
                    input: ServicesSchedulesCreateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesCreateResponse>(
                        {
                            method: 'POST',
                            pathTemplate: '/services/{serviceId}/schedules',
                            procedure: 'services.schedules.create',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                validate: (
                    input: ServicesSchedulesValidateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesValidateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/services/{serviceId}/schedules/validate',
                            procedure: 'services.schedules.validate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                remove: (
                    input: ServicesSchedulesRemoveRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesRemoveResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}',
                            procedure: 'services.schedules.remove',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                update: (
                    input: ServicesSchedulesUpdateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesUpdateResponse>(
                        {
                            method: 'PATCH',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}',
                            procedure: 'services.schedules.update',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                pause: (
                    input: ServicesSchedulesPauseRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesPauseResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}/pause',
                            procedure: 'services.schedules.pause',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                resume: (
                    input: ServicesSchedulesResumeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesResumeResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}/resume',
                            procedure: 'services.schedules.resume',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                runNow: (
                    input: ServicesSchedulesRunNowRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesRunNowResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}/run',
                            procedure: 'services.schedules.runNow',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                runs: (
                    input: ServicesSchedulesRunsRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesRunsResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}/runs',
                            procedure: 'services.schedules.runs',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                run: (
                    input: ServicesSchedulesRunRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesRunResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}/runs/{runId}',
                            procedure: 'services.schedules.run',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                runLogs: (
                    input: ServicesSchedulesRunLogsRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<ServicesSchedulesRunLogsResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/services/{serviceId}/schedules/{scheduleId}/runs/{runId}/logs',
                            procedure: 'services.schedules.runLogs',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input?: ServicesListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services',
                        procedure: 'services.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: ServicesCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services',
                        procedure: 'services.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            catalog: (
                input?: ServicesCatalogRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesCatalogResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/catalog',
                        procedure: 'services.catalog',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            settingsImpact: (
                input: ServicesSettingsImpactRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesSettingsImpactResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{id}/settings/impact',
                        procedure: 'services.settingsImpact',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (input: ServicesGetRequest, options?: GeneratedCallOptions) =>
                this.request<ServicesGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}',
                        procedure: 'services.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            remove: (
                input: ServicesRemoveRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRemoveResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/services/{serviceId}',
                        procedure: 'services.remove',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: ServicesUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/services/{serviceId}',
                        procedure: 'services.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dependencies: (
                input: ServicesDependenciesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesDependenciesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/dependencies',
                        procedure: 'services.dependencies',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            addDependency: (
                input: ServicesAddDependencyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesAddDependencyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/dependencies',
                        procedure: 'services.addDependency',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            dependencyGraph: (
                input: ServicesDependencyGraphRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesDependencyGraphResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/dependencies/graph',
                        procedure: 'services.dependencyGraph',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            removeDependency: (
                input: ServicesRemoveDependencyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRemoveDependencyResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/services/{serviceId}/dependencies/{dependencyId}',
                        procedure: 'services.removeDependency',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateDependency: (
                input: ServicesUpdateDependencyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesUpdateDependencyResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate:
                            '/services/{serviceId}/dependencies/{dependencyId}',
                        procedure: 'services.updateDependency',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deployHook: (
                input: ServicesDeployHookRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesDeployHookResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/deploy-hook',
                        procedure: 'services.deployHook',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createDeployHook: (
                input: ServicesCreateDeployHookRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesCreateDeployHookResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/deploy-hook',
                        procedure: 'services.createDeployHook',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            revokeDeployHook: (
                input: ServicesRevokeDeployHookRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRevokeDeployHookResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/services/{serviceId}/deploy-hook',
                        procedure: 'services.revokeDeployHook',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            attachDomain: (
                input: ServicesAttachDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesAttachDomainResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/domains',
                        procedure: 'services.attachDomain',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            detachDomain: (
                input: ServicesDetachDomainRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesDetachDomainResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/services/{serviceId}/domains/{mappingId}',
                        procedure: 'services.detachDomain',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            environments: (
                input: ServicesEnvironmentsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesEnvironmentsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/environments',
                        procedure: 'services.environments',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            variables: (
                input: ServicesVariablesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesVariablesResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables',
                        procedure: 'services.variables',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            createVariable: (
                input: ServicesCreateVariableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesCreateVariableResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables',
                        procedure: 'services.createVariable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteVariables: (
                input: ServicesDeleteVariablesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesDeleteVariablesResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/delete',
                        procedure: 'services.deleteVariables',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            previewVariableDelete: (
                input: ServicesPreviewVariableDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesPreviewVariableDeleteResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/delete/preview',
                        procedure: 'services.previewVariableDelete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            applyVariablesImport: (
                input: ServicesApplyVariablesImportRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesApplyVariablesImportResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/import/apply',
                        procedure: 'services.applyVariablesImport',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            previewVariablesImport: (
                input: ServicesPreviewVariablesImportRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesPreviewVariablesImportResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/import/preview',
                        procedure: 'services.previewVariablesImport',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            removeVariable: (
                input: ServicesRemoveVariableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRemoveVariableResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/{variableId}',
                        procedure: 'services.removeVariable',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            updateVariable: (
                input: ServicesUpdateVariableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesUpdateVariableResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/{variableId}',
                        procedure: 'services.updateVariable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rotateVariable: (
                input: ServicesRotateVariableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRotateVariableResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/environments/{environmentId}/variables/{variableId}/rotate',
                        procedure: 'services.rotateVariable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            historyDrift: (
                input: ServicesHistoryDriftRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesHistoryDriftResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/history/drift',
                        procedure: 'services.historyDrift',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            manifest: (
                input: ServicesManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesManifestResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/history/manifest',
                        procedure: 'services.manifest',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            applyManifest: (
                input: ServicesApplyManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesApplyManifestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/services/{serviceId}/history/manifest',
                        procedure: 'services.applyManifest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            previewManifest: (
                input: ServicesPreviewManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesPreviewManifestResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/history/manifest/plan',
                        procedure: 'services.previewManifest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            historyRevisions: (
                input: ServicesHistoryRevisionsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesHistoryRevisionsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/history/revisions',
                        procedure: 'services.historyRevisions',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            revisionDiff: (
                input: ServicesRevisionDiffRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRevisionDiffResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/history/revisions/{revisionId}/diff',
                        procedure: 'services.revisionDiff',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restoreRevision: (
                input: ServicesRestoreRevisionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRestoreRevisionResponse>(
                    {
                        method: 'POST',
                        pathTemplate:
                            '/services/{serviceId}/history/revisions/{revisionId}/restore',
                        procedure: 'services.restoreRevision',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            restoreRevisionPreview: (
                input: ServicesRestoreRevisionPreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesRestoreRevisionPreviewResponse>(
                    {
                        method: 'GET',
                        pathTemplate:
                            '/services/{serviceId}/history/revisions/{revisionId}/restore-preview',
                        procedure: 'services.restoreRevisionPreview',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            servicePorts: (
                input: ServicesServicePortsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesServicePortsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/ports',
                        procedure: 'services.servicePorts',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            servicePortProcesses: (
                input: ServicesServicePortProcessesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesServicePortProcessesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/ports/processes',
                        procedure: 'services.servicePortProcesses',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            settings: (
                input: ServicesSettingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesSettingsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/settings',
                        procedure: 'services.settings',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            patchSettings: (
                input: ServicesPatchSettingsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesPatchSettingsResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/services/{serviceId}/settings',
                        procedure: 'services.patchSettings',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            explainSetting: (
                input: ServicesExplainSettingRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<ServicesExplainSettingResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/services/{serviceId}/settings/explain',
                        procedure: 'services.explainSetting',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.settings = {
            accountGet: (options?: GeneratedCallOptions) =>
                this.request<SettingsAccountGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/account',
                        procedure: 'settings.accountGet',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            accountDelete: (
                input: SettingsAccountDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsAccountDeleteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/account/delete',
                        procedure: 'settings.accountDelete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            accountExport: (options?: GeneratedCallOptions) =>
                this.request<SettingsAccountExportResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/account/export',
                        procedure: 'settings.accountExport',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            stepUpGet: (options?: GeneratedCallOptions) =>
                this.request<SettingsStepUpGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/account/step-up',
                        procedure: 'settings.stepUpGet',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            nodeGet: (options?: GeneratedCallOptions) =>
                this.request<SettingsNodeGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/node',
                        procedure: 'settings.nodeGet',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            nodeConfigUpdate: (
                input: SettingsNodeConfigUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsNodeConfigUpdateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/config',
                        procedure: 'settings.nodeConfigUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            databaseTest: (
                input: SettingsDatabaseTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsDatabaseTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/database-test',
                        procedure: 'settings.databaseTest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            appInstanceRevoke: (
                input: SettingsAppInstanceRevokeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsAppInstanceRevokeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/instances/revoke',
                        procedure: 'settings.appInstanceRevoke',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            managedWebOrigin: (
                input: SettingsManagedWebOriginRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsManagedWebOriginResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/web/origin',
                        procedure: 'settings.managedWebOrigin',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            managedWebRestart: (
                input?: SettingsManagedWebRestartRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsManagedWebRestartResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/web/restart',
                        procedure: 'settings.managedWebRestart',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            managedWebToggle: (
                input?: SettingsManagedWebToggleRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsManagedWebToggleResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/web/toggle',
                        procedure: 'settings.managedWebToggle',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            managedWebTunnelDisable: (
                input?: SettingsManagedWebTunnelDisableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsManagedWebTunnelDisableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/web/tunnel/disable',
                        procedure: 'settings.managedWebTunnelDisable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            managedWebTunnelEnable: (
                input: SettingsManagedWebTunnelEnableRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsManagedWebTunnelEnableResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/node/web/tunnel/enable',
                        procedure: 'settings.managedWebTunnelEnable',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            secretsGet: (options?: GeneratedCallOptions) =>
                this.request<SettingsSecretsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/secrets',
                        procedure: 'settings.secretsGet',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            secretsRetire: (
                input: SettingsSecretsRetireRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsSecretsRetireResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/secrets/retire',
                        procedure: 'settings.secretsRetire',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            secretsRotate: (
                input?: SettingsSecretsRotateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<SettingsSecretsRotateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/settings/secrets/rotate',
                        procedure: 'settings.secretsRotate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            secretsStored: (options?: GeneratedCallOptions) =>
                this.request<SettingsSecretsStoredResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/settings/secrets/stored',
                        procedure: 'settings.secretsStored',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.statusPage = {
            checks: (
                input: StatusPageChecksRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageChecksResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-checks/list',
                        procedure: 'statusPage.checks',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            refreshChecks: (
                input: StatusPageRefreshChecksRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageRefreshChecksResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-checks/refresh',
                        procedure: 'statusPage.refreshChecks',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            setCheck: (
                input: StatusPageSetCheckRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageSetCheckResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/status-checks/{serviceId}',
                        procedure: 'statusPage.setCheck',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentUpdateCreate: (
                input: StatusPageIncidentUpdateCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageIncidentUpdateCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-page/incident-updates/create',
                        procedure: 'statusPage.incidentUpdateCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            incidentsList: (
                input: StatusPageIncidentsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageIncidentsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/status-page/incidents',
                        procedure: 'statusPage.incidentsList',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            incidentCreate: (
                input: StatusPageIncidentCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageIncidentCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-page/incidents/create',
                        procedure: 'statusPage.incidentCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            invalidate: (
                input: StatusPageInvalidateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageInvalidateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-page/invalidate',
                        procedure: 'statusPage.invalidate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            preview: (
                input: StatusPagePreviewRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPagePreviewResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-page/preview',
                        procedure: 'statusPage.preview',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            validate: (
                input: StatusPageValidateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageValidateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status-page/validate',
                        procedure: 'statusPage.validate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            confirmSubscription: (
                input: StatusPageConfirmSubscriptionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageConfirmSubscriptionResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status/subscriptions/confirm',
                        procedure: 'statusPage.confirmSubscription',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            unsubscribe: (
                input: StatusPageUnsubscribeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageUnsubscribeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status/subscriptions/unsubscribe',
                        procedure: 'statusPage.unsubscribe',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (
                input: StatusPageGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/status/{slug}',
                        procedure: 'statusPage.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            subscribe: (
                input: StatusPageSubscribeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StatusPageSubscribeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/status/{slug}/subscribe',
                        procedure: 'statusPage.subscribe',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.storage = {
            credentials: {
                list: (
                    input: StorageCredentialsListRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageCredentialsListResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/storage/buckets/{bucketId}/credentials',
                            procedure: 'storage.credentials.list',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                revoke: (
                    input: StorageCredentialsRevokeRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageCredentialsRevokeResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/storage/buckets/{bucketId}/credentials/revoke',
                            procedure: 'storage.credentials.revoke',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                rotate: (
                    input: StorageCredentialsRotateRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageCredentialsRotateResponse>(
                        {
                            method: 'POST',
                            pathTemplate:
                                '/storage/buckets/{bucketId}/credentials/rotate',
                            procedure: 'storage.credentials.rotate',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
            },
            policy: {
                get: (
                    input: StoragePolicyGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StoragePolicyGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/storage/buckets/{bucketId}/policy',
                            procedure: 'storage.policy.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                put: (
                    input: StoragePolicyPutRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StoragePolicyPutResponse>(
                        {
                            method: 'PUT',
                            pathTemplate: '/storage/buckets/{bucketId}/policy',
                            procedure: 'storage.policy.put',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: StoragePolicyDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StoragePolicyDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/storage/buckets/{bucketId}/policy',
                            procedure: 'storage.policy.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
        }
        this.storageBuckets = {
            cors: {
                get: (
                    input: StorageBucketsCorsGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageBucketsCorsGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate: '/storage/buckets/{bucketId}/cors',
                            procedure: 'storageBuckets.cors.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                put: (
                    input: StorageBucketsCorsPutRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageBucketsCorsPutResponse>(
                        {
                            method: 'PUT',
                            pathTemplate: '/storage/buckets/{bucketId}/cors',
                            procedure: 'storageBuckets.cors.put',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: StorageBucketsCorsDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageBucketsCorsDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate: '/storage/buckets/{bucketId}/cors',
                            procedure: 'storageBuckets.cors.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            lifecycle: {
                get: (
                    input: StorageBucketsLifecycleGetRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageBucketsLifecycleGetResponse>(
                        {
                            method: 'GET',
                            pathTemplate:
                                '/storage/buckets/{bucketId}/lifecycle',
                            procedure: 'storageBuckets.lifecycle.get',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
                put: (
                    input: StorageBucketsLifecyclePutRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageBucketsLifecyclePutResponse>(
                        {
                            method: 'PUT',
                            pathTemplate:
                                '/storage/buckets/{bucketId}/lifecycle',
                            procedure: 'storageBuckets.lifecycle.put',
                            hasBody: true,
                        },
                        input,
                        options
                    ),
                delete: (
                    input: StorageBucketsLifecycleDeleteRequest,
                    options?: GeneratedCallOptions
                ) =>
                    this.request<StorageBucketsLifecycleDeleteResponse>(
                        {
                            method: 'DELETE',
                            pathTemplate:
                                '/storage/buckets/{bucketId}/lifecycle',
                            procedure: 'storageBuckets.lifecycle.delete',
                            hasBody: false,
                        },
                        input,
                        options
                    ),
            },
            list: (
                input?: StorageBucketsListRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/storage/buckets/',
                        procedure: 'storageBuckets.list',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            create: (
                input: StorageBucketsCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/storage/buckets/',
                        procedure: 'storageBuckets.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            measureAll: (
                input: StorageBucketsMeasureAllRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsMeasureAllResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/storage/buckets/measure',
                        procedure: 'storageBuckets.measureAll',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            get: (
                input: StorageBucketsGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/storage/buckets/{bucketId}',
                        procedure: 'storageBuckets.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (
                input: StorageBucketsDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/storage/buckets/{bucketId}',
                        procedure: 'storageBuckets.delete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            health: (
                input: StorageBucketsHealthRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsHealthResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/storage/buckets/{bucketId}/health',
                        procedure: 'storageBuckets.health',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            measure: (
                input: StorageBucketsMeasureRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsMeasureResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/storage/buckets/{bucketId}/measure',
                        procedure: 'storageBuckets.measure',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            presignGet: (
                input: StorageBucketsPresignGetRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsPresignGetResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/storage/buckets/{bucketId}/presign/get',
                        procedure: 'storageBuckets.presignGet',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            presignPut: (
                input: StorageBucketsPresignPutRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsPresignPutResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/storage/buckets/{bucketId}/presign/put',
                        procedure: 'storageBuckets.presignPut',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            usage: (
                input: StorageBucketsUsageRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<StorageBucketsUsageResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/storage/buckets/{bucketId}/usage',
                        procedure: 'storageBuckets.usage',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.system = {
            info: (options?: GeneratedCallOptions) =>
                this.request<SystemInfoResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/system/info',
                        procedure: 'system.info',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.template = {
            create: (
                input: TemplateCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/',
                        procedure: 'template.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            catalogue: (
                input?: TemplateCatalogueRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateCatalogueResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/templates/catalogue',
                        procedure: 'template.catalogue',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            browseCatalogue: (
                input?: TemplateBrowseCatalogueRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateBrowseCatalogueResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/templates/catalogue/browse',
                        procedure: 'template.browseCatalogue',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            install: (
                input: TemplateInstallRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateInstallResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/install',
                        procedure: 'template.install',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            validateParameters: (
                input: TemplateValidateParametersRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateValidateParametersResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/parameters/validate',
                        procedure: 'template.validateParameters',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            listRegistryEvents: (
                input?: TemplateListRegistryEventsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateListRegistryEventsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/templates/registry/events',
                        procedure: 'template.listRegistryEvents',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            listRegistryManifests: (options?: GeneratedCallOptions) =>
                this.request<TemplateListRegistryManifestsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/templates/registry/manifests',
                        procedure: 'template.listRegistryManifests',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            importRegistryManifest: (
                input: TemplateImportRegistryManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateImportRegistryManifestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/registry/manifests/import',
                        procedure: 'template.importRegistryManifest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            publishRegistryManifest: (
                input: TemplatePublishRegistryManifestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplatePublishRegistryManifestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/registry/publish',
                        procedure: 'template.publishRegistryManifest',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            listRegistrySources: (options?: GeneratedCallOptions) =>
                this.request<TemplateListRegistrySourcesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/templates/registry/sources',
                        procedure: 'template.listRegistrySources',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            createRegistrySource: (
                input: TemplateCreateRegistrySourceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateCreateRegistrySourceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/registry/sources',
                        procedure: 'template.createRegistrySource',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deleteRegistrySource: (
                input: TemplateDeleteRegistrySourceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateDeleteRegistrySourceResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/templates/registry/sources/delete',
                        procedure: 'template.deleteRegistrySource',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            syncRegistrySource: (
                input: TemplateSyncRegistrySourceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateSyncRegistrySourceResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/registry/sources/sync',
                        procedure: 'template.syncRegistrySource',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            updateRegistrySource: (
                input: TemplateUpdateRegistrySourceRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateUpdateRegistrySourceResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/templates/registry/sources/update',
                        procedure: 'template.updateRegistrySource',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            verifyRegistrySignature: (
                input: TemplateVerifyRegistrySignatureRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateVerifyRegistrySignatureResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/registry/verify',
                        procedure: 'template.verifyRegistrySignature',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            listRollouts: (
                input?: TemplateListRolloutsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateListRolloutsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/templates/rollouts',
                        procedure: 'template.listRollouts',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            runVerification: (
                input: TemplateRunVerificationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateRunVerificationResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/verification/run',
                        procedure: 'template.runVerification',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            applyVersionMigration: (
                input: TemplateApplyVersionMigrationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateApplyVersionMigrationResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/version-migrations/apply',
                        procedure: 'template.applyVersionMigration',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            previewVersionMigration: (
                input: TemplatePreviewVersionMigrationRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplatePreviewVersionMigrationResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/version-migrations/preview',
                        procedure: 'template.previewVersionMigration',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rolloutVersion: (
                input: TemplateRolloutVersionRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateRolloutVersionResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/version-migrations/rollout',
                        procedure: 'template.rolloutVersion',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            update: (
                input: TemplateUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/templates/{id}',
                        procedure: 'template.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            delete: (
                input: TemplateDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/templates/{id}',
                        procedure: 'template.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            detail: (
                input: TemplateDetailRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<TemplateDetailResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/templates/{templateId}/detail',
                        procedure: 'template.detail',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.upgrade = {
            apply: (
                input: UpgradeApplyRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UpgradeApplyResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/upgrade/apply',
                        procedure: 'upgrade.apply',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            begin: (
                input: UpgradeBeginRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UpgradeBeginResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/upgrade/begin',
                        procedure: 'upgrade.begin',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            plan: (input: UpgradePlanRequest, options?: GeneratedCallOptions) =>
                this.request<UpgradePlanResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/upgrade/plan',
                        procedure: 'upgrade.plan',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            preflight: (
                input: UpgradePreflightRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UpgradePreflightResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/upgrade/preflight',
                        procedure: 'upgrade.preflight',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rollback: (
                input: UpgradeRollbackRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UpgradeRollbackResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/upgrade/rollback',
                        procedure: 'upgrade.rollback',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            runs: (
                input?: UpgradeRunsRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UpgradeRunsResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/upgrade/runs',
                        procedure: 'upgrade.runs',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            status: (options?: GeneratedCallOptions) =>
                this.request<UpgradeStatusResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/upgrade/status',
                        procedure: 'upgrade.status',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            updates: (options?: GeneratedCallOptions) =>
                this.request<UpgradeUpdatesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/upgrade/updates',
                        procedure: 'upgrade.updates',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
        }
        this.uploads = {
            get: (input: UploadsGetRequest, options?: GeneratedCallOptions) =>
                this.request<UploadsGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/uploads/archives/{archiveId}',
                        procedure: 'uploads.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.usage = {
            get: (input?: UsageGetRequest, options?: GeneratedCallOptions) =>
                this.request<UsageGetResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/usage',
                        procedure: 'usage.get',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            reportDelete: (
                input: UsageReportDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UsageReportDeleteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/usage/reports/delete',
                        procedure: 'usage.reportDelete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            reportFile: (
                input: UsageReportFileRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UsageReportFileResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/usage/reports/file',
                        procedure: 'usage.reportFile',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            reportGenerate: (
                input: UsageReportGenerateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UsageReportGenerateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/usage/reports/generate',
                        procedure: 'usage.reportGenerate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            scheduleCreate: (
                input: UsageScheduleCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UsageScheduleCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/usage/schedules/create',
                        procedure: 'usage.scheduleCreate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            scheduleDelete: (
                input: UsageScheduleDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UsageScheduleDeleteResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/usage/schedules/delete',
                        procedure: 'usage.scheduleDelete',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            scheduleUpdate: (
                input: UsageScheduleUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<UsageScheduleUpdateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/usage/schedules/update',
                        procedure: 'usage.scheduleUpdate',
                        hasBody: true,
                    },
                    input,
                    options
                ),
        }
        this.webhooks = {
            list: (options?: GeneratedCallOptions) =>
                this.request<WebhooksListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/webhooks',
                        procedure: 'webhooks.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: WebhooksCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/webhooks',
                        procedure: 'webhooks.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            deliveries: (
                input?: WebhooksDeliveriesRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksDeliveriesResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/webhooks/deliveries',
                        procedure: 'webhooks.deliveries',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delivery: (
                input: WebhooksDeliveryRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksDeliveryResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/webhooks/deliveries/{id}',
                        procedure: 'webhooks.delivery',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            redeliver: (
                input: WebhooksRedeliverRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksRedeliverResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/webhooks/deliveries/{id}/redeliver',
                        procedure: 'webhooks.redeliver',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            delete: (
                input: WebhooksDeleteRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksDeleteResponse>(
                    {
                        method: 'DELETE',
                        pathTemplate: '/webhooks/{id}',
                        procedure: 'webhooks.delete',
                        hasBody: false,
                    },
                    input,
                    options
                ),
            update: (
                input: WebhooksUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksUpdateResponse>(
                    {
                        method: 'PATCH',
                        pathTemplate: '/webhooks/{id}',
                        procedure: 'webhooks.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            rotateSecret: (
                input: WebhooksRotateSecretRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksRotateSecretResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/webhooks/{id}/secret',
                        procedure: 'webhooks.rotateSecret',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            test: (
                input: WebhooksTestRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WebhooksTestResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/webhooks/{id}/test',
                        procedure: 'webhooks.test',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
        this.workloadIdentity = {
            list: (options?: GeneratedCallOptions) =>
                this.request<WorkloadIdentityListResponse>(
                    {
                        method: 'GET',
                        pathTemplate: '/workload-identities',
                        procedure: 'workloadIdentity.list',
                        hasBody: false,
                    },
                    undefined,
                    options
                ),
            create: (
                input: WorkloadIdentityCreateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WorkloadIdentityCreateResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/workload-identities',
                        procedure: 'workloadIdentity.create',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            exchange: (
                input: WorkloadIdentityExchangeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WorkloadIdentityExchangeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/workload-identities/exchange',
                        procedure: 'workloadIdentity.exchange',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            update: (
                input: WorkloadIdentityUpdateRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WorkloadIdentityUpdateResponse>(
                    {
                        method: 'PUT',
                        pathTemplate: '/workload-identities/{id}',
                        procedure: 'workloadIdentity.update',
                        hasBody: true,
                    },
                    input,
                    options
                ),
            revoke: (
                input: WorkloadIdentityRevokeRequest,
                options?: GeneratedCallOptions
            ) =>
                this.request<WorkloadIdentityRevokeResponse>(
                    {
                        method: 'POST',
                        pathTemplate: '/workload-identities/{id}/revoke',
                        procedure: 'workloadIdentity.revoke',
                        hasBody: false,
                    },
                    input,
                    options
                ),
        }
    }

    private buildUrl(
        spec: GeneratedOperationSpec,
        input: GeneratedInput | undefined
    ): string {
        const params = input?.params ?? {}
        const templated = spec.pathTemplate.replace(
            /\{([^}]+)\}/gu,
            (_match, name: string) => {
                const value = params[name]
                if (value === undefined || value === null) {
                    throw new TypeError(
                        'GeneratedDeployerClient: missing path parameter "' +
                            name +
                            '" for ' +
                            spec.procedure +
                            '.'
                    )
                }
                return encodeURIComponent(String(value))
            }
        )
        const query: Record<string, QueryValue> = {}
        for (const [key, value] of Object.entries(input?.query ?? {})) {
            if (value === undefined || value === null) continue
            if (Array.isArray(value)) {
                query[key] = value.map((item) => String(item))
            } else if (
                typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean'
            ) {
                query[key] = value
            } else {
                query[key] = String(value)
            }
        }
        return appendQuery(joinUrl(this.runtime.baseUrl, templated), query)
    }

    private buildHeaders(
        accept: string,
        input: GeneratedInput | undefined,
        hasBody: boolean
    ): Record<string, string> {
        const reserved = new Set([
            'accept',
            'authorization',
            'x-api-key',
            'cookie',
            'content-type',
        ])
        const headers: Record<string, string> = { accept }
        for (const [key, value] of Object.entries(this.runtime.headers)) {
            if (!reserved.has(key.toLowerCase())) headers[key] = value
        }
        for (const [key, value] of Object.entries(input?.headers ?? {})) {
            if (value === undefined || value === null) continue
            if (!reserved.has(key.toLowerCase())) headers[key] = String(value)
        }
        if (hasBody) headers['content-type'] = 'application/json'
        if (this.runtime.auth.kind === 'apiKey') {
            Object.assign(headers, authHeaders(this.runtime.auth.token))
        } else if (this.runtime.auth.cookie !== undefined) {
            headers.cookie = this.runtime.auth.cookie
        }
        return headers
    }

    private async request<T>(
        spec: GeneratedOperationSpec,
        input: GeneratedInput | undefined,
        callOptions: GeneratedCallOptions | undefined
    ): Promise<T> {
        const procedure = spec.procedure.split('.')
        const timeoutMs = callOptions?.timeoutMs ?? this.runtime.timeoutMs
        let timedOut = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new AbortController()
        if (timeoutMs > 0) {
            timer = setTimeout(() => {
                timedOut = true
                deadline.abort()
            }, timeoutMs)
        }
        const { signal, cleanup } = combineSignals(
            callOptions?.signal,
            timer === undefined ? undefined : deadline.signal
        )
        try {
            const response = await this.runtime.fetch(
                this.buildUrl(spec, input),
                {
                    method: spec.method,
                    headers: this.buildHeaders(
                        'application/json',
                        input,
                        spec.hasBody
                    ),
                    body: spec.hasBody
                        ? JSON.stringify(input?.body ?? {})
                        : undefined,
                    signal,
                    redirect: 'error',
                    credentials:
                        this.runtime.auth.kind === 'sessionCookie'
                            ? 'include'
                            : undefined,
                }
            )
            if (!response.ok) {
                const text = await response.text().catch(() => '')
                throw httpErrorFromResponse(
                    response.status,
                    parseErrorBody(text),
                    {
                        token: this.runtime.token,
                        timeoutMs,
                        procedure,
                    }
                )
            }
            const text = await response.text()
            if (text.trim() === '') return undefined as unknown as T
            return JSON.parse(text) as unknown as T
        } catch (error) {
            throw normalizeError(error, {
                token: this.runtime.token,
                timeoutMs,
                timedOut,
                callerSignal: callOptions?.signal,
                procedure,
            })
        } finally {
            cleanup()
            if (timer !== undefined) clearTimeout(timer)
        }
    }

    private async *stream<E>(
        spec: GeneratedOperationSpec,
        input: GeneratedInput | undefined,
        callOptions: GeneratedCallOptions | undefined
    ): AsyncGenerator<E, void, undefined> {
        const procedure = spec.procedure.split('.')
        const frames = openSse({
            url: this.buildUrl(spec, input),
            headers: this.buildHeaders('text/event-stream', input, false),
            signal: callOptions?.signal,
            fetch: this.runtime.fetch,
            token: this.runtime.token,
            procedure,
        })
        for await (const frame of frames) {
            if (frame.event === 'error') {
                throw streamErrorFromFrame(frame, {
                    token: this.runtime.token,
                    procedure,
                })
            }
            if (frame.data === '') continue
            yield JSON.parse(frame.data) as unknown as E
        }
    }
}

/** Convenience factory for callers that do not want `new`. */
export function createGeneratedDeployerClient(
    options: GeneratedDeployerClientOptions
): GeneratedDeployerClient {
    return new GeneratedDeployerClient(options)
}

export interface AccessNamespace {
    audit: AccessAuditNamespace
    invitations: AccessInvitationsNamespace
    keys: AccessKeysNamespace
    review: AccessReviewNamespace
    roles: AccessRolesNamespace
    users: AccessUsersNamespace
    /** List accessDecisions */
    decisionLog(
        input?: AccessDecisionLogRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessDecisionLogResponse>
    /** List accessEffectiveExplains */
    effective(
        input: AccessEffectiveRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessEffectiveResponse>
    /** List accessOverviews */
    overview(options?: GeneratedCallOptions): Promise<AccessOverviewResponse>
    /** Create a new accessSimulation */
    simulate(
        input: AccessSimulateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessSimulateResponse>
}

export interface AccessAuditNamespace {
    /** List accessAudits */
    export(
        input?: AccessAuditExportRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessAuditExportResponse>
    /** List accessAudits */
    list(
        input?: AccessAuditListRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessAuditListResponse>
}

export interface AccessInvitationsNamespace {
    /** Create a new accessInvitation */
    accept(
        input: AccessInvitationsAcceptRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessInvitationsAcceptResponse>
    /** Create a new accessInvitation */
    create(
        input: AccessInvitationsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessInvitationsCreateResponse>
    /** List accessInvitations */
    list(options?: GeneratedCallOptions): Promise<AccessInvitationsListResponse>
    /** Get accessInvitation by id */
    preview(
        input: AccessInvitationsPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessInvitationsPreviewResponse>
    /** Create a new accessInvitation */
    resend(
        input: AccessInvitationsResendRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessInvitationsResendResponse>
    /** Delete accessInvitation */
    revoke(
        input: AccessInvitationsRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessInvitationsRevokeResponse>
}

export interface AccessKeysNamespace {
    /** Create a new accessApiKey */
    create(
        input: AccessKeysCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessKeysCreateResponse>
    /** List accessApiKeys */
    list(options?: GeneratedCallOptions): Promise<AccessKeysListResponse>
    /** Update an existing accessApiKey */
    rename(
        input: AccessKeysRenameRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessKeysRenameResponse>
    /** Delete accessApiKey */
    revoke(
        input: AccessKeysRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessKeysRevokeResponse>
    /** Create a new accessApiKey */
    rotate(
        input: AccessKeysRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessKeysRotateResponse>
}

export interface AccessReviewNamespace {
    cancel(
        input: AccessReviewCancelRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewCancelResponse>
    complete(
        input: AccessReviewCompleteRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewCompleteResponse>
    /** Create a new accessReviewCampaign */
    create(
        input: AccessReviewCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewCreateResponse>
    /** Update an existing accessReviewItem */
    decide(
        input: AccessReviewDecideRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewDecideResponse>
    /** List accessReviewCampaigns */
    export(
        input: AccessReviewExportRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewExportResponse>
    /** Get accessReviewCampaign by id */
    get(
        input: AccessReviewGetRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewGetResponse>
    /** List accessReviewCampaigns */
    list(
        input?: AccessReviewListRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewListResponse>
    /** Create a new accessReviewReminder */
    remind(
        input: AccessReviewRemindRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewRemindResponse>
    /** List accessReviewReminders */
    reminders(
        input: AccessReviewRemindersRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewRemindersResponse>
    retry(
        input: AccessReviewRetryRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewRetryResponse>
    /** List accessReviewReviewerss */
    reviewers(
        options?: GeneratedCallOptions
    ): Promise<AccessReviewReviewersResponse>
    start(
        input: AccessReviewStartRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessReviewStartResponse>
}

export interface AccessRolesNamespace {
    /** Create a new accessRoleAssignment */
    assign(
        input: AccessRolesAssignRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesAssignResponse>
    /** List accessRoleAssignments */
    assignments(
        input?: AccessRolesAssignmentsRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesAssignmentsResponse>
    /** Create a new accessRole */
    create(
        input: AccessRolesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesCreateResponse>
    /** Delete accessRole */
    delete(
        input: AccessRolesDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesDeleteResponse>
    /** List accessRoleAssignments */
    effective(
        input: AccessRolesEffectiveRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesEffectiveResponse>
    /** List accessRoles */
    list(options?: GeneratedCallOptions): Promise<AccessRolesListResponse>
    /** List accessRoleAssignments */
    scopeOptions(
        options?: GeneratedCallOptions
    ): Promise<AccessRolesScopeOptionsResponse>
    /** Get accessRoleCapabilityDiff by id */
    templateDiff(
        input: AccessRolesTemplateDiffRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesTemplateDiffResponse>
    /** List accessRoleTemplatess */
    templates(
        input?: AccessRolesTemplatesRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesTemplatesResponse>
    /** Delete accessRoleAssignment */
    unassign(
        input: AccessRolesUnassignRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesUnassignResponse>
    /** Partially update accessRole */
    update(
        input: AccessRolesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessRolesUpdateResponse>
}

export interface AccessUsersNamespace {
    /** Delete accessUser */
    delete(
        input: AccessUsersDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersDeleteResponse>
    /** Get accessUser by id */
    get(
        input: AccessUsersGetRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersGetResponse>
    /** List accessUsers */
    list(
        input?: AccessUsersListRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersListResponse>
    /** Create a new accessUser */
    revokeAllSessions(
        input: AccessUsersRevokeAllSessionsRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersRevokeAllSessionsResponse>
    /** Delete accessUser */
    revokeSession(
        input: AccessUsersRevokeSessionRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersRevokeSessionResponse>
    /** Create a new accessUser */
    setPassword(
        input: AccessUsersSetPasswordRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersSetPasswordResponse>
    /** Create a new accessUser */
    setRole(
        input: AccessUsersSetRoleRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersSetRoleResponse>
    /** Create a new accessUser */
    setSuspension(
        input: AccessUsersSetSuspensionRequest,
        options?: GeneratedCallOptions
    ): Promise<AccessUsersSetSuspensionResponse>
}

export interface ActivityNamespace {
    watches: ActivityWatchesNamespace
    /** List bffActivityPages */
    list(
        input: ActivityListRequest,
        options?: GeneratedCallOptions
    ): Promise<ActivityListResponse>
}

export interface ActivityWatchesNamespace {
    /** List bffWatchLists */
    list(
        input?: ActivityWatchesListRequest,
        options?: GeneratedCallOptions
    ): Promise<ActivityWatchesListResponse>
    /** Create a new bffWatchAck */
    unwatch(
        input: ActivityWatchesUnwatchRequest,
        options?: GeneratedCallOptions
    ): Promise<ActivityWatchesUnwatchResponse>
    /** Create a new bffWatchWatch */
    watch(
        input: ActivityWatchesWatchRequest,
        options?: GeneratedCallOptions
    ): Promise<ActivityWatchesWatchResponse>
}

export interface AiNamespace {
    /** Get aiControl by id */
    control(options?: GeneratedCallOptions): Promise<AiControlResponse>
    /** Create a new aiControlSet */
    controlSet(
        input: AiControlSetRequest,
        options?: GeneratedCallOptions
    ): Promise<AiControlSetResponse>
    /** Get aiStatus by id */
    status(options?: GeneratedCallOptions): Promise<AiStatusResponse>
    /** Create a new aiSuggestion */
    suggest(
        input: AiSuggestRequest,
        options?: GeneratedCallOptions
    ): Promise<AiSuggestResponse>
    /** Get aiSuggestionGet by suggestionId */
    suggestion(
        input: AiSuggestionRequest,
        options?: GeneratedCallOptions
    ): Promise<AiSuggestionResponse>
    /** List aiSuggestionLists */
    suggestions(
        input?: AiSuggestionsRequest,
        options?: GeneratedCallOptions
    ): Promise<AiSuggestionsResponse>
    /** Get aiUsage by id */
    usage(
        input?: AiUsageRequest,
        options?: GeneratedCallOptions
    ): Promise<AiUsageResponse>
}

export interface AlertsNamespace {
    /** Create a new alertMaintenanceWindowCreate */
    createMaintenance(
        input: AlertsCreateMaintenanceRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsCreateMaintenanceResponse>
    /** Create a new alertRuleCreate */
    createRule(
        input: AlertsCreateRuleRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsCreateRuleResponse>
    /** Create a new alertSilenceCreate */
    createSilence(
        input: AlertsCreateSilenceRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsCreateSilenceResponse>
    /** Delete alertMaintenanceDelete */
    deleteMaintenance(
        input: AlertsDeleteMaintenanceRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsDeleteMaintenanceResponse>
    /** Delete alertRuleDelete */
    deleteRule(
        input: AlertsDeleteRuleRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsDeleteRuleResponse>
    /** Delete alertSilenceDelete */
    deleteSilence(
        input: AlertsDeleteSilenceRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsDeleteSilenceResponse>
    /** Create a new alertRuleDryRun */
    dryRunRule(
        input: AlertsDryRunRuleRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsDryRunRuleResponse>
    /** Get alertMaintenanceOverview by id */
    maintenance(
        options?: GeneratedCallOptions
    ): Promise<AlertsMaintenanceResponse>
    /** List alertRuleHistorys */
    ruleHistory(
        input?: AlertsRuleHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsRuleHistoryResponse>
    /** Get alertRulesOverview by id */
    rules(options?: GeneratedCallOptions): Promise<AlertsRulesResponse>
    /** Partially update alertMaintenanceWindowUpdate */
    updateMaintenance(
        input: AlertsUpdateMaintenanceRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsUpdateMaintenanceResponse>
    /** Partially update alertRuleUpdate */
    updateRule(
        input: AlertsUpdateRuleRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsUpdateRuleResponse>
    /** Partially update alertSilenceUpdate */
    updateSilence(
        input: AlertsUpdateSilenceRequest,
        options?: GeneratedCallOptions
    ): Promise<AlertsUpdateSilenceResponse>
}

export interface AuditNamespace {
    dsar: AuditDsarNamespace
    evidence: AuditEvidenceNamespace
    /** List platformAuditExports */
    export(
        input?: AuditExportRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditExportResponse>
    /** Create a new platformAuditLegalHold */
    holdApprove(
        input: AuditHoldApproveRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditHoldApproveResponse>
    /** Create a new platformAuditLegalHold */
    holdCreate(
        input: AuditHoldCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditHoldCreateResponse>
    /** Create a new platformAuditLegalHold */
    holdReject(
        input: AuditHoldRejectRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditHoldRejectResponse>
    /** Create a new platformAuditLegalHold */
    holdRelease(
        input: AuditHoldReleaseRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditHoldReleaseResponse>
    /** List platformAuditLegalHolds */
    holds(
        input?: AuditHoldsRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditHoldsResponse>
    /** List platformAudits */
    list(
        input?: AuditListRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditListResponse>
    /** Create a new platformAuditPrune */
    prune(
        input: AuditPruneRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditPruneResponse>
    /** List platformAuditRetentions */
    retention(options?: GeneratedCallOptions): Promise<AuditRetentionResponse>
    /** Create a new platformAuditRetentionRun */
    retentionEnforce(
        input: AuditRetentionEnforceRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditRetentionEnforceResponse>
    /** Run retention enforcement across every scope */
    retentionEnforceAll(
        input: AuditRetentionEnforceAllRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditRetentionEnforceAllResponse>
    /** List platformAuditRetentions */
    retentionPolicies(
        options?: GeneratedCallOptions
    ): Promise<AuditRetentionPoliciesResponse>
    /** Write one scope retention policy */
    retentionUpdate(
        input: AuditRetentionUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditRetentionUpdateResponse>
    /** List platformAuditVerifys */
    verify(
        input?: AuditVerifyRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditVerifyResponse>
}

export interface AuditDsarNamespace {
    /** Create a new dsarRequest */
    erasure(
        input: AuditDsarErasureRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditDsarErasureResponse>
    /** Create a new dsarRequest */
    export(
        input: AuditDsarExportRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditDsarExportResponse>
    /** Get dsarRequest by id */
    get(
        input: AuditDsarGetRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditDsarGetResponse>
    /** List dsarRequests */
    list(
        input?: AuditDsarListRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditDsarListResponse>
}

export interface AuditEvidenceNamespace {
    /** Create a new complianceEvidenceBundle */
    generate(
        input: AuditEvidenceGenerateRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditEvidenceGenerateResponse>
    /** Get complianceEvidenceBundle by id */
    get(
        input: AuditEvidenceGetRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditEvidenceGetResponse>
    /** List complianceEvidenceBundles */
    list(
        input?: AuditEvidenceListRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditEvidenceListResponse>
    /** Create a new complianceEvidenceBundle */
    verify(
        input: AuditEvidenceVerifyRequest,
        options?: GeneratedCallOptions
    ): Promise<AuditEvidenceVerifyResponse>
}

export interface AuthNamespace {
    /** Create a new authForgotPassword */
    forgotPassword(
        input: AuthForgotPasswordRequest,
        options?: GeneratedCallOptions
    ): Promise<AuthForgotPasswordResponse>
    /** Get authRecoveryStatus by id */
    recoveryStatus(
        options?: GeneratedCallOptions
    ): Promise<AuthRecoveryStatusResponse>
    /** Create a new authResetPassword */
    resetPassword(
        input: AuthResetPasswordRequest,
        options?: GeneratedCallOptions
    ): Promise<AuthResetPasswordResponse>
    /** List authSessions */
    session(options?: GeneratedCallOptions): Promise<AuthSessionResponse>
}

export interface BackupsNamespace {
    /** Create a new backupsCopy */
    copy(
        input: BackupsCopyRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsCopyResponse>
    /** Create a new backupsCreate */
    create(
        input: BackupsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsCreateResponse>
    /** Delete backupsDelete */
    delete(
        input: BackupsDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsDeleteResponse>
    /** Get backupsDownload by backupId */
    download(
        input: BackupsDownloadRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsDownloadResponse>
    /** Create a new backupsDrill */
    drill(
        input: BackupsDrillRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsDrillResponse>
    /** Get backupsList by id */
    list(options?: GeneratedCallOptions): Promise<BackupsListResponse>
    /** Create a new backupsRestore */
    restore(
        input: BackupsRestoreRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsRestoreResponse>
    /** List backupsRunss */
    runs(
        input?: BackupsRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsRunsResponse>
    /** Get backupsSchedule by id */
    schedule(options?: GeneratedCallOptions): Promise<BackupsScheduleResponse>
    /** Create a new backupsScheduleUpdate */
    updateSchedule(
        input: BackupsUpdateScheduleRequest,
        options?: GeneratedCallOptions
    ): Promise<BackupsUpdateScheduleResponse>
}

export interface BillingNamespace {
    accounts: BillingAccountsNamespace
    budgets: BillingBudgetsNamespace
    checkout: BillingCheckoutNamespace
    costCentres: BillingCostCentresNamespace
    invoices: BillingInvoicesNamespace
    meta: BillingMetaNamespace
    plans: BillingPlansNamespace
    priceSheets: BillingPriceSheetsNamespace
    showback: BillingShowbackNamespace
    subscriptions: BillingSubscriptionsNamespace
}

export interface BillingAccountsNamespace {
    /** Create a new billingAccount */
    create(
        input: BillingAccountsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingAccountsCreateResponse>
    /** List billingAccounts */
    get(options?: GeneratedCallOptions): Promise<BillingAccountsGetResponse>
    /** List billingPaymentMethodLists */
    paymentMethods(
        options?: GeneratedCallOptions
    ): Promise<BillingAccountsPaymentMethodsResponse>
    /** Create a new billingAccount */
    update(
        input: BillingAccountsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingAccountsUpdateResponse>
}

export interface BillingBudgetsNamespace {
    /** List billingBudgetAlertLists */
    alerts(
        input?: BillingBudgetsAlertsRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingBudgetsAlertsResponse>
    /** Create a new billingBudget */
    create(
        input: BillingBudgetsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingBudgetsCreateResponse>
    /** Create a new billingBudgetStatusList */
    evaluate(
        input: BillingBudgetsEvaluateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingBudgetsEvaluateResponse>
    /** List billingBudgetLists */
    list(options?: GeneratedCallOptions): Promise<BillingBudgetsListResponse>
    /** Create a new billingDeleted */
    remove(
        input: BillingBudgetsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingBudgetsRemoveResponse>
    /** List billingBudgetStatusLists */
    status(
        input?: BillingBudgetsStatusRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingBudgetsStatusResponse>
    /** Create a new billingBudget */
    update(
        input: BillingBudgetsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingBudgetsUpdateResponse>
}

export interface BillingCheckoutNamespace {
    /** Create a new billingCheckoutSession */
    create(
        input: BillingCheckoutCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCheckoutCreateResponse>
    /** List billingCheckoutSessions */
    get(
        input: BillingCheckoutGetRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCheckoutGetResponse>
}

export interface BillingCostCentresNamespace {
    /** Create a new billingCostCentreAssignment */
    assign(
        input: BillingCostCentresAssignRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCostCentresAssignResponse>
    /** Create a new billingCostCentre */
    create(
        input: BillingCostCentresCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCostCentresCreateResponse>
    /** List billingCostCentreLists */
    list(
        options?: GeneratedCallOptions
    ): Promise<BillingCostCentresListResponse>
    /** Create a new billingDeleted */
    remove(
        input: BillingCostCentresRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCostCentresRemoveResponse>
    /** Create a new billingDeleted */
    unassign(
        input: BillingCostCentresUnassignRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCostCentresUnassignResponse>
    /** Create a new billingCostCentre */
    update(
        input: BillingCostCentresUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingCostCentresUpdateResponse>
}

export interface BillingInvoicesNamespace {
    /** Create a new billingInvoiceDetail */
    createDraft(
        input: BillingInvoicesCreateDraftRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesCreateDraftResponse>
    /** Create a new billingFile */
    exportCsv(
        input: BillingInvoicesExportCsvRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesExportCsvResponse>
    /** List billingInvoiceDetails */
    get(
        input: BillingInvoicesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesGetResponse>
    /** Create a new billingInvoiceDetail */
    issue(
        input: BillingInvoicesIssueRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesIssueResponse>
    /** List billingInvoiceLists */
    list(
        input?: BillingInvoicesListRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesListResponse>
    /** Create a new billingInvoiceDetail */
    markPaid(
        input: BillingInvoicesMarkPaidRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesMarkPaidResponse>
    /** Create a new billingInvoiceDetail */
    markUncollectible(
        input: BillingInvoicesMarkUncollectibleRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesMarkUncollectibleResponse>
    /** Create a new billingInvoicePdf */
    pdf(
        input: BillingInvoicesPdfRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesPdfResponse>
    /** List billingInvoiceArtifacts */
    pdfArtifact(
        input: BillingInvoicesPdfArtifactRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesPdfArtifactResponse>
    /** List billingInvoicePreviews */
    preview(
        input: BillingInvoicesPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesPreviewResponse>
    /** List billingInvoiceReconciliations */
    reconciliation(
        input: BillingInvoicesReconciliationRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesReconciliationResponse>
    /** Create a new billingInvoiceDetail */
    retry(
        input: BillingInvoicesRetryRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesRetryResponse>
    /** Create a new billingInvoiceDetail */
    void(
        input: BillingInvoicesVoidRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingInvoicesVoidResponse>
}

export interface BillingMetaNamespace {
    /** List billingMetas */
    get(options?: GeneratedCallOptions): Promise<BillingMetaGetResponse>
}

export interface BillingPlansNamespace {
    /** Create a new billingPlanChange */
    applyChange(
        input: BillingPlansApplyChangeRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPlansApplyChangeResponse>
    /** List billingPlanChangeLists */
    changeHistory(
        input?: BillingPlansChangeHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPlansChangeHistoryResponse>
    /** List billingPlanChangePreviews */
    previewChange(
        input: BillingPlansPreviewChangeRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPlansPreviewChangeResponse>
    /** Create a new billingPlanPrice */
    setPrice(
        input: BillingPlansSetPriceRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPlansSetPriceResponse>
}

export interface BillingPriceSheetsNamespace {
    /** Create a new billingPriceSheet */
    activate(
        input: BillingPriceSheetsActivateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPriceSheetsActivateResponse>
    /** Create a new billingPriceSheet */
    archive(
        input: BillingPriceSheetsArchiveRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPriceSheetsArchiveResponse>
    /** Create a new billingPriceSheet */
    create(
        input: BillingPriceSheetsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPriceSheetsCreateResponse>
    /** List billingPriceSheetLists */
    list(
        input?: BillingPriceSheetsListRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPriceSheetsListResponse>
    /** Create a new billingPriceSheet */
    update(
        input: BillingPriceSheetsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingPriceSheetsUpdateResponse>
}

export interface BillingShowbackNamespace {
    /** Create a new billingFile */
    exportCsv(
        input: BillingShowbackExportCsvRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingShowbackExportCsvResponse>
    /** List billingShowbackReports */
    report(
        input?: BillingShowbackReportRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingShowbackReportResponse>
}

export interface BillingSubscriptionsNamespace {
    /** Create a new billingSubscription */
    cancel(
        input: BillingSubscriptionsCancelRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingSubscriptionsCancelResponse>
    /** Create a new billingSubscription */
    changePlan(
        input: BillingSubscriptionsChangePlanRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingSubscriptionsChangePlanResponse>
    /** List billingSubscriptions */
    get(
        options?: GeneratedCallOptions
    ): Promise<BillingSubscriptionsGetResponse>
    /** Create a new billingSubscription */
    resume(
        input: BillingSubscriptionsResumeRequest,
        options?: GeneratedCallOptions
    ): Promise<BillingSubscriptionsResumeResponse>
}

export interface BoardNamespace {
    /** List boards */
    get(options?: GeneratedCallOptions): Promise<BoardGetResponse>
}

export interface BriefNamespace {
    /** Create a new briefAck */
    ack(
        input: BriefAckRequest,
        options?: GeneratedCallOptions
    ): Promise<BriefAckResponse>
    /** List briefs */
    get(options?: GeneratedCallOptions): Promise<BriefGetResponse>
}

export interface BuildsNamespace {
    /** Get buildArtifact by id */
    artifact(
        input: BuildsArtifactRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsArtifactResponse>
    /** List buildArtifactLists */
    artifacts(
        input?: BuildsArtifactsRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsArtifactsResponse>
    /** Get buildAttempt by id */
    attempt(
        input: BuildsAttemptRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsAttemptResponse>
    /** List buildAttemptLists */
    attempts(
        input?: BuildsAttemptsRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsAttemptsResponse>
    /** List buildCapabilitiess */
    capabilities(
        options?: GeneratedCallOptions
    ): Promise<BuildsCapabilitiesResponse>
    /** Delete buildRegistryDeleteTag */
    deleteRegistryTag(
        input: BuildsDeleteRegistryTagRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsDeleteRegistryTagResponse>
    /** Get buildLogs by id */
    logs(
        input: BuildsLogsRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsLogsResponse>
    /** List buildLogStreams */
    logStream(
        input: BuildsLogStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<BuildsLogStreamEvent>
    /** List buildRegistryCredentialLists */
    registryCredentials(
        input: BuildsRegistryCredentialsRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsRegistryCredentialsResponse>
    /** Create a new buildRegistryGc */
    registryGc(
        input: BuildsRegistryGcRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsRegistryGcResponse>
    /** List buildRegistryImageInspects */
    registryImage(
        input: BuildsRegistryImageRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsRegistryImageResponse>
    /** List buildRegistryImageLists */
    registryImages(
        input: BuildsRegistryImagesRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsRegistryImagesResponse>
    /** Delete buildRegistryCredentialRemove */
    removeRegistryCredential(
        input: BuildsRemoveRegistryCredentialRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsRemoveRegistryCredentialResponse>
    /** Create a new buildRegistryCredential */
    saveRegistryCredential(
        input: BuildsSaveRegistryCredentialRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsSaveRegistryCredentialResponse>
    /** List buildVulnerabilitiess */
    vulnerabilities(
        input: BuildsVulnerabilitiesRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildsVulnerabilitiesResponse>
}

export interface BuildServersNamespace {
    /** Get buildServerConfig by id */
    get(options?: GeneratedCallOptions): Promise<BuildServersGetResponse>
    /** Get buildServerStatus by id */
    status(options?: GeneratedCallOptions): Promise<BuildServersStatusResponse>
    /** Create a new buildServerTest */
    test(
        input: BuildServersTestRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildServersTestResponse>
    /** Create a new buildServerConfig */
    update(
        input: BuildServersUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<BuildServersUpdateResponse>
}

export interface CdnNamespace {
    /** Create a new cdnConfiguration */
    create(
        input: CdnCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnCreateResponse>
    /** Delete cdnConfiguration */
    delete(
        input: CdnDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnDeleteResponse>
    /** Get cdnConfiguration by id */
    get(
        input: CdnGetRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnGetResponse>
    /** List cdnConfigurations */
    list(
        input?: CdnListRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnListResponse>
    /** Create a new cdnConfiguration */
    purge(
        input: CdnPurgeRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnPurgeResponse>
    /** List cdnConfigurations */
    purges(
        input: CdnPurgesRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnPurgesResponse>
    /** Get cdnConfiguration by id */
    status(options?: GeneratedCallOptions): Promise<CdnStatusResponse>
    /** Partially update cdnConfiguration */
    update(
        input: CdnUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<CdnUpdateResponse>
}

export interface ChatopsNamespace {
    /** Create a ChatOps connection */
    connectionCreate(
        input: ChatopsConnectionCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<ChatopsConnectionCreateResponse>
    /** Disable a ChatOps connection */
    connectionDisable(
        input: ChatopsConnectionDisableRequest,
        options?: GeneratedCallOptions
    ): Promise<ChatopsConnectionDisableResponse>
    /** ChatOps connections (secrets are reported as configured booleans) */
    connectionsList(
        options?: GeneratedCallOptions
    ): Promise<ChatopsConnectionsListResponse>
    /** Update a ChatOps connection */
    connectionUpdate(
        input: ChatopsConnectionUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<ChatopsConnectionUpdateResponse>
    /** ChatOps invocation audit rows */
    invocationsList(
        input?: ChatopsInvocationsListRequest,
        options?: GeneratedCallOptions
    ): Promise<ChatopsInvocationsListResponse>
}

export interface CommentsNamespace {
    /** Create a new bffComment */
    create(
        input: CommentsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<CommentsCreateResponse>
    /** Get bffCommentHistory by commentId */
    history(
        input: CommentsHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<CommentsHistoryResponse>
    /** List bffCommentPages */
    list(
        input: CommentsListRequest,
        options?: GeneratedCallOptions
    ): Promise<CommentsListResponse>
    /** Delete bffCommentRemoved */
    remove(
        input: CommentsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<CommentsRemoveResponse>
    /** Update an existing bffComment */
    update(
        input: CommentsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<CommentsUpdateResponse>
}

export interface ConfigNamespace {
    /** List configDiffs */
    diff(options?: GeneratedCallOptions): Promise<ConfigDiffResponse>
    /** List configEffectives */
    effective(options?: GeneratedCallOptions): Promise<ConfigEffectiveResponse>
    /** List configExports */
    export(options?: GeneratedCallOptions): Promise<ConfigExportResponse>
    /** List configValues */
    get(
        input: ConfigGetRequest,
        options?: GeneratedCallOptions
    ): Promise<ConfigGetResponse>
    /** Create a new configApply */
    set(
        input: ConfigSetRequest,
        options?: GeneratedCallOptions
    ): Promise<ConfigSetResponse>
}

export interface ContainersNamespace {
    /** List containerDetails */
    detail(
        input: ContainersDetailRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersDetailResponse>
    /** Create a new containerCreateDirectory */
    fileCreateDirectory(
        input: ContainersFileCreateDirectoryRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersFileCreateDirectoryResponse>
    /** Create a new containerDeletePath */
    fileDelete(
        input: ContainersFileDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersFileDeleteResponse>
    /** List containerReadFiles */
    fileRead(
        input: ContainersFileReadRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersFileReadResponse>
    /** List containerFiless */
    files(
        input: ContainersFilesRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersFilesResponse>
    /** Create a new containerWriteFile */
    fileWrite(
        input: ContainersFileWriteRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersFileWriteResponse>
    /** List containerMetricHistorys */
    metricHistory(
        input: ContainersMetricHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersMetricHistoryResponse>
    /** List containerMetricsStreams */
    metrics(
        input: ContainersMetricsRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<ContainersMetricsEvent>
    /** List containerProcessess */
    processes(
        input: ContainersProcessesRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersProcessesResponse>
    /** Create a new containerProcessSignal */
    processSignal(
        input: ContainersProcessSignalRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersProcessSignalResponse>
    /** Create a new containerTerminalClose */
    terminalClose(
        input: ContainersTerminalCloseRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersTerminalCloseResponse>
    /** List containerTerminalHistorys */
    terminalHistory(
        input: ContainersTerminalHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersTerminalHistoryResponse>
    /** Create a new containerTerminalInput */
    terminalInput(
        input: ContainersTerminalInputRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersTerminalInputResponse>
    /** Create a new containerTerminalOpen */
    terminalOpen(
        input: ContainersTerminalOpenRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersTerminalOpenResponse>
    /** Create a new containerTerminalResize */
    terminalResize(
        input: ContainersTerminalResizeRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersTerminalResizeResponse>
    /** List containerTerminalSessionss */
    terminalSessions(
        input: ContainersTerminalSessionsRequest,
        options?: GeneratedCallOptions
    ): Promise<ContainersTerminalSessionsResponse>
    /** List containerTerminalStreams */
    terminalStream(
        input: ContainersTerminalStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<ContainersTerminalStreamEvent>
}

export interface DatabasesNamespace {
    branches: DatabasesBranchesNamespace
    /** Get databaseBackupSchedule by id */
    backupDestinationStatus(
        input: DatabasesBackupDestinationStatusRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupDestinationStatusResponse>
    /** Create a new databaseBackupDrill */
    backupDrill(
        input: DatabasesBackupDrillRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupDrillResponse>
    /** List databaseBackupExecutions */
    backupExecutionList(
        input?: DatabasesBackupExecutionListRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupExecutionListResponse>
    /** Create a new databaseBackupExecution */
    backupRun(
        input: DatabasesBackupRunRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupRunResponse>
    /** Create a new databaseBackupSchedule */
    backupScheduleCreate(
        input: DatabasesBackupScheduleCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupScheduleCreateResponse>
    /** Delete databaseBackupSchedule */
    backupScheduleDelete(
        input: DatabasesBackupScheduleDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupScheduleDeleteResponse>
    /** List databaseBackupSchedules */
    backupScheduleEvents(
        input: DatabasesBackupScheduleEventsRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupScheduleEventsResponse>
    /** List databaseBackupSchedules */
    backupScheduleList(
        input?: DatabasesBackupScheduleListRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupScheduleListResponse>
    /** Create a new databaseBackupSchedule */
    backupSchedulePause(
        input: DatabasesBackupSchedulePauseRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupSchedulePauseResponse>
    /** Create a new databaseBackupSchedule */
    backupScheduleResume(
        input: DatabasesBackupScheduleResumeRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupScheduleResumeResponse>
    /** Update an existing databaseBackupSchedule */
    backupScheduleUpdate(
        input: DatabasesBackupScheduleUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBackupScheduleUpdateResponse>
    /** Get databaseConnectionHelper by id */
    connectionHelper(
        input: DatabasesConnectionHelperRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesConnectionHelperResponse>
    /** Create a new managedDatabase */
    connectionString(
        input: DatabasesConnectionStringRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesConnectionStringResponse>
    /** Create a new managedDatabase */
    create(
        input: DatabasesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesCreateResponse>
    /** Delete managedDatabase */
    delete(
        input: DatabasesDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesDeleteResponse>
    /** Create a new databaseOperation */
    deletePlan(
        input: DatabasesDeletePlanRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesDeletePlanResponse>
    /** Get managedDatabase by id */
    findById(
        input: DatabasesFindByIdRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesFindByIdResponse>
    /** Create a new databaseHaStatus */
    haDisable(
        input: DatabasesHaDisableRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesHaDisableResponse>
    /** Create a new databaseHaStatus */
    haEnable(
        input: DatabasesHaEnableRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesHaEnableResponse>
    /** Create a new databaseHaFailover */
    haFailover(
        input: DatabasesHaFailoverRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesHaFailoverResponse>
    /** Get databaseHaStatus by id */
    haStatus(
        input: DatabasesHaStatusRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesHaStatusResponse>
    /** Create a new databaseHaStatus */
    haUpdate(
        input: DatabasesHaUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesHaUpdateResponse>
    /** Get databaseOperation by id */
    health(
        input: DatabasesHealthRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesHealthResponse>
    /** Create a new databaseImportExecution */
    importDump(
        input: DatabasesImportDumpRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesImportDumpResponse>
    /** Get databaseImportExecution by id */
    importExecutionGet(
        input: DatabasesImportExecutionGetRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesImportExecutionGetResponse>
    /** List databaseImportExecutionLists */
    importExecutionList(
        input: DatabasesImportExecutionListRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesImportExecutionListResponse>
    /** List databaseImportExecutions */
    importExecutionStream(
        input: DatabasesImportExecutionStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<DatabasesImportExecutionStreamEvent>
    /** List managedDatabases */
    list(
        input?: DatabasesListRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesListResponse>
    /** Get databaseOperation by id */
    operation(
        input: DatabasesOperationRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesOperationResponse>
    /** List databaseOperations */
    operations(
        input: DatabasesOperationsRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesOperationsResponse>
    /** Create a new databasePitrBaseBackup */
    pitrBaseBackup(
        input: DatabasesPitrBaseBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrBaseBackupResponse>
    /** Create a new databasePitrStatus */
    pitrDisable(
        input: DatabasesPitrDisableRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrDisableResponse>
    /** Create a new databasePitrStatus */
    pitrEnable(
        input: DatabasesPitrEnableRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrEnableResponse>
    /** Create a new databasePitrRestore */
    pitrRestore(
        input: DatabasesPitrRestoreRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrRestoreResponse>
    /** List databasePitrRestoreHistorys */
    pitrRestoreHistory(
        input: DatabasesPitrRestoreHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrRestoreHistoryResponse>
    /** Create a new databasePitrRestorePlan */
    pitrRestorePlan(
        input: DatabasesPitrRestorePlanRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrRestorePlanResponse>
    /** Create a new databasePitrRollback */
    pitrRollback(
        input: DatabasesPitrRollbackRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrRollbackResponse>
    /** Get databasePitrStatus by id */
    pitrStatus(
        input: DatabasesPitrStatusRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrStatusResponse>
    /** Get databasePitrWal by id */
    pitrWal(
        input: DatabasesPitrWalRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesPitrWalResponse>
    /** Create a new databaseOperation */
    resize(
        input: DatabasesResizeRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesResizeResponse>
    /** Create a new managedDatabase */
    restart(
        input: DatabasesRestartRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesRestartResponse>
    /** Create a new databaseOperation */
    restore(
        input: DatabasesRestoreRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesRestoreResponse>
    /** Create a new databaseOperation */
    rotateCredentials(
        input: DatabasesRotateCredentialsRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesRotateCredentialsResponse>
    /** Create a new managedDatabase */
    start(
        input: DatabasesStartRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesStartResponse>
    /** Create a new managedDatabase */
    stop(
        input: DatabasesStopRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesStopResponse>
    /** Create a new databaseOperation */
    upgradeEngine(
        input: DatabasesUpgradeEngineRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesUpgradeEngineResponse>
    /** Create a new serviceVolumeBackupSchedule */
    volumeBackupScheduleCreate(
        input: DatabasesVolumeBackupScheduleCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesVolumeBackupScheduleCreateResponse>
    /** Delete serviceVolumeBackupScheduleDelete */
    volumeBackupScheduleDelete(
        input: DatabasesVolumeBackupScheduleDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesVolumeBackupScheduleDeleteResponse>
    /** List serviceVolumeBackupScheduleLists */
    volumeBackupScheduleList(
        input?: DatabasesVolumeBackupScheduleListRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesVolumeBackupScheduleListResponse>
    /** Create a new serviceVolumeBackupScheduleRun */
    volumeBackupScheduleRun(
        input: DatabasesVolumeBackupScheduleRunRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesVolumeBackupScheduleRunResponse>
    /** List serviceVolumeBackupRunLists */
    volumeBackupScheduleRuns(
        input: DatabasesVolumeBackupScheduleRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesVolumeBackupScheduleRunsResponse>
    /** Update an existing serviceVolumeBackupSchedule */
    volumeBackupScheduleUpdate(
        input: DatabasesVolumeBackupScheduleUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesVolumeBackupScheduleUpdateResponse>
}

export interface DatabasesBranchesNamespace {
    /** Create a new databaseBranch */
    clone(
        input: DatabasesBranchesCloneRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesCloneResponse>
    /** Create a new databaseBranch */
    create(
        input: DatabasesBranchesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesCreateResponse>
    /** Delete databaseBranch */
    delete(
        input: DatabasesBranchesDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesDeleteResponse>
    /** Create a new databaseBranch */
    expire(
        input: DatabasesBranchesExpireRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesExpireResponse>
    /** Get databaseBranch by branchId */
    get(
        input: DatabasesBranchesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesGetResponse>
    /** List databaseBranchs */
    list(
        input?: DatabasesBranchesListRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesListResponse>
    /** List databaseBranchs */
    listForSource(
        input: DatabasesBranchesListForSourceRequest,
        options?: GeneratedCallOptions
    ): Promise<DatabasesBranchesListForSourceResponse>
}

export interface DeclarativeNamespace {
    environments: DeclarativeEnvironmentsNamespace
    matrix: DeclarativeMatrixNamespace
    secrets: DeclarativeSecretsNamespace
    /** Create a new declarativeApply */
    apply(
        input: DeclarativeApplyRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeApplyResponse>
    /** Get declarativeDrift by id */
    drift(
        input: DeclarativeDriftRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeDriftResponse>
    /** List declarativeHistorys */
    history(
        input: DeclarativeHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeHistoryResponse>
    /** Create a new declarativePlan */
    plan(
        input: DeclarativePlanRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativePlanResponse>
}

export interface DeclarativeEnvironmentsNamespace {
    /** Create a new declarativeEnvironmentClone */
    clone(
        input: DeclarativeEnvironmentsCloneRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeEnvironmentsCloneResponse>
    /** List declarativeEnvironmentss */
    list(
        input?: DeclarativeEnvironmentsListRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeEnvironmentsListResponse>
    /** Update an existing declarativeEnvironmentPause */
    pause(
        input: DeclarativeEnvironmentsPauseRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeEnvironmentsPauseResponse>
    /** Create a new declarativeEnvironmentPromote */
    promote(
        input: DeclarativeEnvironmentsPromoteRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeEnvironmentsPromoteResponse>
}

export interface DeclarativeMatrixNamespace {
    /** Create a new declarativeMatrix */
    copy(
        input: DeclarativeMatrixCopyRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeMatrixCopyResponse>
    /** Create a new declarativeMatrix */
    preview(
        input: DeclarativeMatrixPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeMatrixPreviewResponse>
    /** Get declarativeMatrix by id */
    read(
        input: DeclarativeMatrixReadRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeMatrixReadResponse>
    /** Update an existing declarativeMatrix */
    save(
        input: DeclarativeMatrixSaveRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeMatrixSaveResponse>
}

export interface DeclarativeSecretsNamespace {
    /** Create a new declarativeSecret */
    create(
        input: DeclarativeSecretsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeSecretsCreateResponse>
    /** List declarativeSecrets */
    list(
        input: DeclarativeSecretsListRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeSecretsListResponse>
    /** Delete declarativeSecret */
    remove(
        input: DeclarativeSecretsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<DeclarativeSecretsRemoveResponse>
}

export interface DevSessionsNamespace {
    /** List devSessionsCurrents */
    current(
        input: DevSessionsCurrentRequest,
        options?: GeneratedCallOptions
    ): Promise<DevSessionsCurrentResponse>
    /** Create a new devSessionsHeartbeat */
    heartbeat(
        input: DevSessionsHeartbeatRequest,
        options?: GeneratedCallOptions
    ): Promise<DevSessionsHeartbeatResponse>
    /** List devSessionsHistorys */
    history(
        input: DevSessionsHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<DevSessionsHistoryResponse>
    /** Create a new devSessionsSetCapability */
    setCapability(
        input: DevSessionsSetCapabilityRequest,
        options?: GeneratedCallOptions
    ): Promise<DevSessionsSetCapabilityResponse>
    /** Create a new devSessionsStart */
    start(
        input: DevSessionsStartRequest,
        options?: GeneratedCallOptions
    ): Promise<DevSessionsStartResponse>
    /** Create a new devSessionsStop */
    stop(
        input: DevSessionsStopRequest,
        options?: GeneratedCallOptions
    ): Promise<DevSessionsStopResponse>
}

export interface DiagnosticsNamespace {
    /** Create a new diagnosticsCollect */
    collect(
        input: DiagnosticsCollectRequest,
        options?: GeneratedCallOptions
    ): Promise<DiagnosticsCollectResponse>
    /** Get diagnosticsDownload by id */
    download(
        input: DiagnosticsDownloadRequest,
        options?: GeneratedCallOptions
    ): Promise<DiagnosticsDownloadResponse>
    /** Get diagnosticsGet by id */
    get(
        input: DiagnosticsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<DiagnosticsGetResponse>
    /** List diagnosticsLists */
    list(
        input?: DiagnosticsListRequest,
        options?: GeneratedCallOptions
    ): Promise<DiagnosticsListResponse>
    /** Create a new diagnosticsUpload */
    upload(
        input: DiagnosticsUploadRequest,
        options?: GeneratedCallOptions
    ): Promise<DiagnosticsUploadResponse>
}

export interface DockerCleanupNamespace {
    /** Get dockerCleanupPolicy by id */
    policy(options?: GeneratedCallOptions): Promise<DockerCleanupPolicyResponse>
    /** Create a new dockerCleanupRun */
    run(
        input: DockerCleanupRunRequest,
        options?: GeneratedCallOptions
    ): Promise<DockerCleanupRunResponse>
    /** Get dockerCleanupRun by id */
    runDetail(
        input: DockerCleanupRunDetailRequest,
        options?: GeneratedCallOptions
    ): Promise<DockerCleanupRunDetailResponse>
    /** List dockerCleanupRuns */
    runs(
        input?: DockerCleanupRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<DockerCleanupRunsResponse>
    /** Get dockerCleanupStatus by id */
    status(options?: GeneratedCallOptions): Promise<DockerCleanupStatusResponse>
    /** Create a new dockerCleanupPolicy */
    updatePolicy(
        input: DockerCleanupUpdatePolicyRequest,
        options?: GeneratedCallOptions
    ): Promise<DockerCleanupUpdatePolicyResponse>
}

export interface EdgeNamespace {
    /** Create a new edgeFunction */
    create(
        input: EdgeCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeCreateResponse>
    /** Delete edgeFunction */
    delete(
        input: EdgeDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeDeleteResponse>
    /** Create a new edgeFunction */
    deploy(
        input: EdgeDeployRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeDeployResponse>
    /** List edgeFunctions */
    deployments(
        input: EdgeDeploymentsRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeDeploymentsResponse>
    /** Get edgeFunction by id */
    get(
        input: EdgeGetRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeGetResponse>
    /** List edgeFunctions */
    list(
        input?: EdgeListRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeListResponse>
    /** Create a new edgeFunction */
    rollback(
        input: EdgeRollbackRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeRollbackResponse>
    /** Partially update edgeFunction */
    update(
        input: EdgeUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeUpdateResponse>
    /** Get edgeFunction by id */
    versions(
        input: EdgeVersionsRequest,
        options?: GeneratedCallOptions
    ): Promise<EdgeVersionsResponse>
}

export interface EmailNamespace {
    /** Get emailSettings by id */
    status(options?: GeneratedCallOptions): Promise<EmailStatusResponse>
    /** Create a new emailTestResult */
    test(
        input: EmailTestRequest,
        options?: GeneratedCallOptions
    ): Promise<EmailTestResponse>
    /** Create a new emailSettingsUpdate */
    update(
        input: EmailUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<EmailUpdateResponse>
}

export interface EnvironmentsCloneNamespace {
    /** Create a new environmentCloneManifest */
    cloneManifest(
        input: EnvironmentsCloneCloneManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsCloneCloneManifestResponse>
}

export interface EnvironmentsDiffNamespace {
    /** Get environmentDiff by projectId */
    diff(
        input: EnvironmentsDiffDiffRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsDiffDiffResponse>
}

export interface EnvironmentsMatrixNamespace {
    /** Create a new environmentMatrix */
    clearOverride(
        input: EnvironmentsMatrixClearOverrideRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsMatrixClearOverrideResponse>
    /** Get environmentMatrix by id */
    get(
        input: EnvironmentsMatrixGetRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsMatrixGetResponse>
    /** Create a new environmentMatrix */
    setDefault(
        input: EnvironmentsMatrixSetDefaultRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsMatrixSetDefaultResponse>
    /** Create a new environmentMatrix */
    setOverride(
        input: EnvironmentsMatrixSetOverrideRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsMatrixSetOverrideResponse>
}

export interface EnvironmentsPauseNamespace {
    /** Get environmentPauseState by environmentId */
    getState(
        input: EnvironmentsPauseGetStateRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsPauseGetStateResponse>
    /** Create a new environmentPauseState */
    pause(
        input: EnvironmentsPausePauseRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsPausePauseResponse>
    /** Create a new environmentPauseState */
    resume(
        input: EnvironmentsPauseResumeRequest,
        options?: GeneratedCallOptions
    ): Promise<EnvironmentsPauseResumeResponse>
}

export interface FlagsNamespace {
    /** Create a new featureFlagCreate */
    create(
        input: FlagsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsCreateResponse>
    /** Delete featureFlagDelete */
    delete(
        input: FlagsDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsDeleteResponse>
    /** Create a new featureFlagEvaluate */
    evaluate(
        input: FlagsEvaluateRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsEvaluateResponse>
    /** Get featureFlagEvents by id */
    events(
        input: FlagsEventsRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsEventsResponse>
    /** Get featureFlag by id */
    get(
        input: FlagsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsGetResponse>
    /** List featureFlagLists */
    list(
        input?: FlagsListRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsListResponse>
    /** Partially update featureFlagUpdate */
    update(
        input: FlagsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<FlagsUpdateResponse>
}

export interface FleetNamespace {
    /** List fleetActivitys */
    activity(
        input?: FleetActivityRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetActivityResponse>
    /** List fleetActivityStreams */
    activityStream(
        input?: FleetActivityStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<FleetActivityStreamEvent>
    /** List fleetAdmissionss */
    admissions(
        input?: FleetAdmissionsRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetAdmissionsResponse>
    /** Create a new fleetApplyNodeLifecycle */
    applyNodeLifecycle(
        input: FleetApplyNodeLifecycleRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetApplyNodeLifecycleResponse>
    /** Create a new fleetChangeNode */
    changeNode(
        input: FleetChangeNodeRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetChangeNodeResponse>
    /** Create a new fleetContainerAction */
    containerAction(
        input: FleetContainerActionRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetContainerActionResponse>
    /** List fleetContainerLogss */
    containerLogs(
        input: FleetContainerLogsRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetContainerLogsResponse>
    /** List fleetContainerss */
    containers(
        input?: FleetContainersRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetContainersResponse>
    /** Create a new fleetDeleteAllocation */
    deleteAllocation(
        input: FleetDeleteAllocationRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetDeleteAllocationResponse>
    /** List fleetEventRetentions */
    eventRetention(
        options?: GeneratedCallOptions
    ): Promise<FleetEventRetentionResponse>
    /** Create a new fleetForceUpdateSwarmService */
    forceUpdateSwarmService(
        input: FleetForceUpdateSwarmServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetForceUpdateSwarmServiceResponse>
    /** List fleetImagess */
    images(
        input?: FleetImagesRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetImagesResponse>
    /** List fleetImageScanEvents */
    imageScan(
        input: FleetImageScanRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<FleetImageScanEvent>
    /** List fleetImageScanHistorys */
    imageScanHistory(
        input: FleetImageScanHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetImageScanHistoryResponse>
    /** List fleetImageScanPolicys */
    imageScanPolicy(
        options?: GeneratedCallOptions
    ): Promise<FleetImageScanPolicyResponse>
    /** List fleetImageScanRollups */
    imageScanRollup(
        options?: GeneratedCallOptions
    ): Promise<FleetImageScanRollupResponse>
    /** Create a new fleetIssueGuest */
    issueGuest(
        input: FleetIssueGuestRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetIssueGuestResponse>
    /** Create a new fleetIssueJoinToken */
    issueJoinToken(
        input: FleetIssueJoinTokenRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetIssueJoinTokenResponse>
    /** List fleetMemberships */
    membership(
        input?: FleetMembershipRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetMembershipResponse>
    /** List fleetNodeDetails */
    node(
        input: FleetNodeRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetNodeResponse>
    /** List fleetNodeEvacuations */
    nodeEvacuation(
        options?: GeneratedCallOptions
    ): Promise<FleetNodeEvacuationResponse>
    /** List fleetOverviews */
    overview(options?: GeneratedCallOptions): Promise<FleetOverviewResponse>
    /** Create a new fleetPlanRegionFailover */
    planRegionFailover(
        input: FleetPlanRegionFailoverRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetPlanRegionFailoverResponse>
    /** List fleetPlatformServicess */
    platformServices(
        options?: GeneratedCallOptions
    ): Promise<FleetPlatformServicesResponse>
    /** Create a new fleetPreviewNodeLifecycle */
    previewNodeLifecycle(
        input: FleetPreviewNodeLifecycleRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetPreviewNodeLifecycleResponse>
    /** Create a new fleetPruneImages */
    pruneImages(
        input: FleetPruneImagesRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetPruneImagesResponse>
    /** Create a new fleetPullImage */
    pullImage(
        input: FleetPullImageRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetPullImageResponse>
    /** List fleetRegionFailoverDecisionss */
    regionFailoverDecisions(
        input?: FleetRegionFailoverDecisionsRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRegionFailoverDecisionsResponse>
    /** Create a new fleetRemoveSwarmService */
    removeSwarmService(
        input: FleetRemoveSwarmServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRemoveSwarmServiceResponse>
    /** Create a new fleetRemoveVolume */
    removeVolume(
        input: FleetRemoveVolumeRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRemoveVolumeResponse>
    /** Create a new fleetResolveAdmission */
    resolveAdmission(
        input: FleetResolveAdmissionRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetResolveAdmissionResponse>
    /** Create a new fleetRetryOverlay */
    retryOverlay(
        input?: FleetRetryOverlayRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRetryOverlayResponse>
    /** Create a new fleetRevokeGuest */
    revokeGuest(
        input: FleetRevokeGuestRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRevokeGuestResponse>
    /** Create a new fleetRevokeJoinToken */
    revokeJoinToken(
        input: FleetRevokeJoinTokenRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRevokeJoinTokenResponse>
    /** Create a new fleetRollbackSwarmService */
    rollbackSwarmService(
        input: FleetRollbackSwarmServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetRollbackSwarmServiceResponse>
    /** Create a new fleetSaveAllocation */
    saveAllocation(
        input: FleetSaveAllocationRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetSaveAllocationResponse>
    /** Create a new fleetScaleSwarmService */
    scaleSwarmService(
        input: FleetScaleSwarmServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetScaleSwarmServiceResponse>
    /** List fleetServiceProvenances */
    serviceProvenance(
        input?: FleetServiceProvenanceRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetServiceProvenanceResponse>
    /** Create a new fleetSetCapacity */
    setCapacity(
        input: FleetSetCapacityRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetSetCapacityResponse>
    /** List fleetEngineEventss */
    swarmEvents(
        input?: FleetSwarmEventsRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetSwarmEventsResponse>
    /** List fleetNetworkss */
    swarmNetworks(
        input?: FleetSwarmNetworksRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetSwarmNetworksResponse>
    /** List fleetSwarmServiceDetails */
    swarmService(
        input: FleetSwarmServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetSwarmServiceResponse>
    /** List fleetSwarmServicess */
    swarmServices(
        options?: GeneratedCallOptions
    ): Promise<FleetSwarmServicesResponse>
    /** List fleetTaskss */
    tasks(
        input?: FleetTasksRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetTasksResponse>
    /** Create a new fleetTriggerNodeEvacuation */
    triggerNodeEvacuation(
        input: FleetTriggerNodeEvacuationRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetTriggerNodeEvacuationResponse>
    /** Create a new fleetUpdateEventRetention */
    updateEventRetention(
        input: FleetUpdateEventRetentionRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetUpdateEventRetentionResponse>
    /** Create a new fleetUpdateImageScanPolicy */
    updateImageScanPolicy(
        input: FleetUpdateImageScanPolicyRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetUpdateImageScanPolicyResponse>
    /** Create a new fleetUpdateNode */
    updateNode(
        input: FleetUpdateNodeRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetUpdateNodeResponse>
    /** List fleetVolumess */
    volumes(
        input?: FleetVolumesRequest,
        options?: GeneratedCallOptions
    ): Promise<FleetVolumesResponse>
}

export interface GroupAccessNamespace {
    /** Create a new groupGrant */
    create(
        input: GroupAccessCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupAccessCreateResponse>
    /** Who can do what on a group, and where each grant comes from */
    effective(
        input: GroupAccessEffectiveRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupAccessEffectiveResponse>
    /** List the grants held on a group */
    list(
        input: GroupAccessListRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupAccessListResponse>
    /** Delete groupGrantAck */
    remove(
        input: GroupAccessRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupAccessRemoveResponse>
    /** Partially update groupGrantAck */
    update(
        input: GroupAccessUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupAccessUpdateResponse>
}

export interface GroupsNamespace {
    dependencies: GroupsDependenciesNamespace
    settings: GroupsSettingsNamespace
    /** Create a new groupCreate */
    create(
        input: GroupsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsCreateResponse>
    /** Create a new groupEnvironment */
    declareEnvironment(
        input: GroupsDeclareEnvironmentRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsDeclareEnvironmentResponse>
    /** Get groupDomains by groupId */
    domains(
        input: GroupsDomainsRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsDomainsResponse>
    /** Create a new groupMoveService */
    moveService(
        input: GroupsMoveServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsMoveServiceResponse>
    /** Delete groupUpdate */
    remove(
        input: GroupsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsRemoveResponse>
    /** Delete groupUpdate */
    removeEnvironment(
        input: GroupsRemoveEnvironmentRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsRemoveEnvironmentResponse>
    /** Delete groupUpdate */
    resetSetting(
        input: GroupsResetSettingRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsResetSettingResponse>
    /** Create a new groupTree */
    save(
        input: GroupsSaveRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSaveResponse>
    /** Get groupSettingsSchema by id */
    schema(options?: GeneratedCallOptions): Promise<GroupsSchemaResponse>
    /** Create a new groupBlueprint */
    setBlueprint(
        input: GroupsSetBlueprintRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSetBlueprintResponse>
    /** Create a new groupSetting */
    setSetting(
        input: GroupsSetSettingRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSetSettingResponse>
    /** Create a new groupTree */
    sync(
        input: GroupsSyncRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSyncResponse>
    /** Create a new groupTree */
    tree(
        input: GroupsTreeRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsTreeResponse>
    /** Partially update groupUpdate */
    update(
        input: GroupsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsUpdateResponse>
    /** Partially update groupUpdate */
    updateEnvironment(
        input: GroupsUpdateEnvironmentRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsUpdateEnvironmentResponse>
}

export interface GroupsDependenciesNamespace {
    /** Create a new groupDependencyAdd */
    add(
        input: GroupsDependenciesAddRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsDependenciesAddResponse>
    /** Get effectiveDependencies by serviceId */
    effective(
        input: GroupsDependenciesEffectiveRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsDependenciesEffectiveResponse>
    /** List groupDependencys */
    list(
        input: GroupsDependenciesListRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsDependenciesListResponse>
    /** Delete groupDependencyRemove */
    remove(
        input: GroupsDependenciesRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsDependenciesRemoveResponse>
}

export interface GroupsSettingsNamespace {
    /** Get groupSettingsExplain by groupId */
    explain(
        input: GroupsSettingsExplainRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSettingsExplainResponse>
    /** Partially update groupSettings */
    patch(
        input: GroupsSettingsPatchRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSettingsPatchResponse>
    /** Get groupSettings by groupId */
    read(
        input: GroupsSettingsReadRequest,
        options?: GeneratedCallOptions
    ): Promise<GroupsSettingsReadResponse>
}

export interface HealthNamespace {
    /** List platformStatuss */
    status(options?: GeneratedCallOptions): Promise<HealthStatusResponse>
}

export interface I18nNamespace {
    /** Get i18nPreference by id */
    getPreference(
        options?: GeneratedCallOptions
    ): Promise<I18nGetPreferenceResponse>
    /** Create a new i18nPreferenceUpdated */
    setPreference(
        input: I18nSetPreferenceRequest,
        options?: GeneratedCallOptions
    ): Promise<I18nSetPreferenceResponse>
}

export interface IdentitySsoNamespace {
    domains: IdentitySsoDomainsNamespace
    providers: IdentitySsoProvidersNamespace
    scimGroups: IdentitySsoScimGroupsNamespace
    scimTokens: IdentitySsoScimTokensNamespace
    securityPolicy: IdentitySsoSecurityPolicyNamespace
    /** List ssoProviders */
    publicProviders(
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoPublicProvidersResponse>
}

export interface IdentitySsoDomainsNamespace {
    /** Create a new ssoDomainVerification */
    createChallenge(
        input: IdentitySsoDomainsCreateChallengeRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoDomainsCreateChallengeResponse>
    /** List ssoDomainVerifications */
    list(
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoDomainsListResponse>
    /** Delete ssoDomainVerification */
    remove(
        input: IdentitySsoDomainsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoDomainsRemoveResponse>
    /** Create a new ssoDomainVerification */
    verify(
        input: IdentitySsoDomainsVerifyRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoDomainsVerifyResponse>
}

export interface IdentitySsoProvidersNamespace {
    /** Create a new ssoProvider */
    create(
        input: IdentitySsoProvidersCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersCreateResponse>
    /** List ssoProviders */
    list(
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersListResponse>
    /** Create a new ssoProvider */
    probe(
        input: IdentitySsoProvidersProbeRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersProbeResponse>
    /** Create a new ssoProvider */
    reload(
        input?: IdentitySsoProvidersReloadRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersReloadResponse>
    /** Delete ssoProvider */
    remove(
        input: IdentitySsoProvidersRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersRemoveResponse>
    /** List ssoProviders */
    status(
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersStatusResponse>
    /** Partially update ssoProvider */
    update(
        input: IdentitySsoProvidersUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoProvidersUpdateResponse>
}

export interface IdentitySsoScimGroupsNamespace {
    /** List scimGroups */
    list(
        input?: IdentitySsoScimGroupsListRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoScimGroupsListResponse>
    /** Partially update scimGroup */
    setRole(
        input: IdentitySsoScimGroupsSetRoleRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoScimGroupsSetRoleResponse>
}

export interface IdentitySsoScimTokensNamespace {
    /** Create a new scimToken */
    create(
        input: IdentitySsoScimTokensCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoScimTokensCreateResponse>
    /** List scimTokens */
    list(
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoScimTokensListResponse>
    /** Delete scimToken */
    revoke(
        input: IdentitySsoScimTokensRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoScimTokensRevokeResponse>
}

export interface IdentitySsoSecurityPolicyNamespace {
    /** Get mfaPolicy by id */
    get(
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoSecurityPolicyGetResponse>
    /** Create a new mfaPolicy */
    update(
        input: IdentitySsoSecurityPolicyUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IdentitySsoSecurityPolicyUpdateResponse>
}

export interface InboxNamespace {
    /** Create a new inboxApprovalDecision */
    approvalDecide(
        input: InboxApprovalDecideRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxApprovalDecideResponse>
    /** List inboxApprovals */
    approvalList(
        options?: GeneratedCallOptions
    ): Promise<InboxApprovalListResponse>
    /** Create a new inboxAttentionAssign */
    attentionAssign(
        input: InboxAttentionAssignRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxAttentionAssignResponse>
    /** List inboxAttentions */
    attentionList(
        input?: InboxAttentionListRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxAttentionListResponse>
    /** Create a new inboxAttentionSnooze */
    attentionSnooze(
        input: InboxAttentionSnoozeRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxAttentionSnoozeResponse>
    /** List inboxBells */
    bell(options?: GeneratedCallOptions): Promise<InboxBellResponse>
    /** Create a new inboxDismiss */
    dismiss(
        input: InboxDismissRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxDismissResponse>
    /** Create a new inboxIncidentAck */
    incidentAck(
        input: InboxIncidentAckRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentAckResponse>
    /** Create a new inboxIncidentClose */
    incidentClose(
        input: InboxIncidentCloseRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentCloseResponse>
    /** Get inboxIncident by incidentId */
    incidentGet(
        input: InboxIncidentGetRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentGetResponse>
    /** List inboxIncidents */
    incidentList(
        input?: InboxIncidentListRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentListResponse>
    /** Create a new inboxIncidentNote */
    incidentNote(
        input: InboxIncidentNoteRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentNoteResponse>
    /** Create a new inboxPostmortemActionCreate */
    incidentPostmortemActionCreate(
        input: InboxIncidentPostmortemActionCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemActionCreateResponse>
    /** Delete inboxPostmortemActionDelete */
    incidentPostmortemActionDelete(
        input: InboxIncidentPostmortemActionDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemActionDeleteResponse>
    /** Partially update inboxPostmortemActionUpdate */
    incidentPostmortemActionUpdate(
        input: InboxIncidentPostmortemActionUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemActionUpdateResponse>
    /** Create a new inboxPostmortem */
    incidentPostmortemApprove(
        input: InboxIncidentPostmortemApproveRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemApproveResponse>
    /** Create a new inboxPostmortemCreate */
    incidentPostmortemCreate(
        input: InboxIncidentPostmortemCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemCreateResponse>
    /** Get inboxPostmortem by incidentId */
    incidentPostmortemGet(
        input: InboxIncidentPostmortemGetRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemGetResponse>
    /** Create a new inboxPostmortem */
    incidentPostmortemPublish(
        input: InboxIncidentPostmortemPublishRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemPublishResponse>
    /** Partially update inboxPostmortemUpdate */
    incidentPostmortemUpdate(
        input: InboxIncidentPostmortemUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentPostmortemUpdateResponse>
    /** Create a new inboxIncidentVerification */
    incidentVerify(
        input: InboxIncidentVerifyRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxIncidentVerifyResponse>
    /** List inboxs */
    list(
        input?: InboxListRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxListResponse>
    /** Create a new inboxSeen */
    markSeen(
        input: InboxMarkSeenRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxMarkSeenResponse>
    /** Create a new inboxRestore */
    restore(
        input: InboxRestoreRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxRestoreResponse>
    /** Create a new inboxSnooze */
    snooze(
        input: InboxSnoozeRequest,
        options?: GeneratedCallOptions
    ): Promise<InboxSnoozeResponse>
}

export interface IngressNamespace {
    chains: IngressChainsNamespace
    routes: IngressRoutesNamespace
    /** Get ingressCompiled by id */
    compiled(
        input: IngressCompiledRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressCompiledResponse>
    /** Create a new ingressMiddleware */
    create(
        input: IngressCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressCreateResponse>
    /** Delete ingressValue */
    deleteValue(
        input: IngressDeleteValueRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressDeleteValueResponse>
    /** Get ingressMiddleware by id */
    get(
        input: IngressGetRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressGetResponse>
    /** List ingressKinds */
    kinds(options?: GeneratedCallOptions): Promise<IngressKindsResponse>
    /** List ingressMiddlewares */
    list(options?: GeneratedCallOptions): Promise<IngressListResponse>
    /** Create a new ingressPreview */
    preview(
        input: IngressPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressPreviewResponse>
    /** Create a new ingressPublishResult */
    publish(
        input: IngressPublishRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressPublishResponse>
    /** Delete ingressMiddleware */
    remove(
        input: IngressRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressRemoveResponse>
    /** Create a new ingressPublishResult */
    rollback(
        input: IngressRollbackRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressRollbackResponse>
    /** List ingressSnapshots */
    snapshots(
        input?: IngressSnapshotsRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressSnapshotsResponse>
    /** Update an existing ingressMiddleware */
    update(
        input: IngressUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressUpdateResponse>
    /** Create a new ingressValue */
    upsertValue(
        input: IngressUpsertValueRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressUpsertValueResponse>
    /** List ingressValues */
    values(
        input: IngressValuesRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressValuesResponse>
}

export interface IngressChainsNamespace {
    /** Create a new ingressChain */
    create(
        input: IngressChainsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressChainsCreateResponse>
    /** Get ingressChain by id */
    get(
        input: IngressChainsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressChainsGetResponse>
    /** List ingressChains */
    list(options?: GeneratedCallOptions): Promise<IngressChainsListResponse>
    /** Create a new ingressChainPreview */
    preview(
        input: IngressChainsPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressChainsPreviewResponse>
    /** Delete ingressChain */
    remove(
        input: IngressChainsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressChainsRemoveResponse>
    /** Update an existing ingressChain */
    update(
        input: IngressChainsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressChainsUpdateResponse>
}

export interface IngressRoutesNamespace {
    /** Create a new ingressRoute */
    create(
        input: IngressRoutesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressRoutesCreateResponse>
    /** Get ingressRoute by id */
    get(
        input: IngressRoutesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressRoutesGetResponse>
    /** List ingressRoutes */
    list(options?: GeneratedCallOptions): Promise<IngressRoutesListResponse>
    /** Delete ingressRoute */
    remove(
        input: IngressRoutesRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressRoutesRemoveResponse>
    /** Update an existing ingressRoute */
    update(
        input: IngressRoutesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IngressRoutesUpdateResponse>
}

export interface IntegrationsNamespace {
    gitProviders: IntegrationsGitProvidersNamespace
    /** Create a new integrationBitbucketAccount */
    bitbucketAccountCreate(
        input: IntegrationsBitbucketAccountCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketAccountCreateResponse>
    /** Delete integrationDeleted */
    bitbucketAccountDelete(
        input: IntegrationsBitbucketAccountDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketAccountDeleteResponse>
    /** Partially update integrationBitbucketAccount */
    bitbucketAccountUpdate(
        input: IntegrationsBitbucketAccountUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketAccountUpdateResponse>
    /** List integrationBitbucketBranchess */
    bitbucketBranches(
        input: IntegrationsBitbucketBranchesRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketBranchesResponse>
    /** List integrationBitbucketReposs */
    bitbucketRepos(
        input?: IntegrationsBitbucketReposRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketReposResponse>
    /** List integrationBitbucketTagss */
    bitbucketTags(
        input: IntegrationsBitbucketTagsRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketTagsResponse>
    /** List integrationBitbucketWorkspacess */
    bitbucketWorkspaces(
        input?: IntegrationsBitbucketWorkspacesRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsBitbucketWorkspacesResponse>
    /** Create a new integrationChannelSaved */
    channelCreate(
        input: IntegrationsChannelCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsChannelCreateResponse>
    /** Delete integrationDeleted */
    channelDelete(
        input: IntegrationsChannelDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsChannelDeleteResponse>
    /** List integrationChannelss */
    channels(
        options?: GeneratedCallOptions
    ): Promise<IntegrationsChannelsResponse>
    /** Create a new integrationChannelTest */
    channelTest(
        input: IntegrationsChannelTestRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsChannelTestResponse>
    /** Partially update integrationChannelSaved */
    channelUpdate(
        input: IntegrationsChannelUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsChannelUpdateResponse>
    /** List integrationDeliveriess */
    deliveries(
        input?: IntegrationsDeliveriesRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsDeliveriesResponse>
    /** Create a new integrationGiteaAccount */
    giteaAccountCreate(
        input: IntegrationsGiteaAccountCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGiteaAccountCreateResponse>
    /** Delete integrationDeleted */
    giteaAccountDelete(
        input: IntegrationsGiteaAccountDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGiteaAccountDeleteResponse>
    /** Partially update integrationGiteaAccount */
    giteaAccountUpdate(
        input: IntegrationsGiteaAccountUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGiteaAccountUpdateResponse>
    /** List integrationGithubAppChecks */
    githubAppCheck(
        input: IntegrationsGithubAppCheckRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubAppCheckResponse>
    /** Create a new integrationGithubApp */
    githubAppCreate(
        input: IntegrationsGithubAppCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubAppCreateResponse>
    /** Delete integrationDeleted */
    githubAppDelete(
        input: IntegrationsGithubAppDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubAppDeleteResponse>
    /** Partially update integrationGithubApp */
    githubAppUpdate(
        input: IntegrationsGithubAppUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubAppUpdateResponse>
    /** List integrationGithubBranchess */
    githubBranches(
        input: IntegrationsGithubBranchesRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubBranchesResponse>
    /** List integrationGithubDetections */
    githubDetect(
        input: IntegrationsGithubDetectRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubDetectResponse>
    /** Create a new integrationGithubInstallFinish */
    githubInstallFinish(
        input: IntegrationsGithubInstallFinishRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubInstallFinishResponse>
    /** Create a new integrationGithubManifestFinish */
    githubManifestFinish(
        input: IntegrationsGithubManifestFinishRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubManifestFinishResponse>
    /** Create a new integrationGithubManifestStart */
    githubManifestStart(
        input: IntegrationsGithubManifestStartRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubManifestStartResponse>
    /** List integrationGithubReposs */
    githubRepos(
        input: IntegrationsGithubReposRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubReposResponse>
    /** Create a new integrationGithubApp */
    githubTokenCreate(
        input: IntegrationsGithubTokenCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGithubTokenCreateResponse>
    /** Create a new integrationGitlabAccount */
    gitlabAccountCreate(
        input: IntegrationsGitlabAccountCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGitlabAccountCreateResponse>
    /** Delete integrationDeleted */
    gitlabAccountDelete(
        input: IntegrationsGitlabAccountDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGitlabAccountDeleteResponse>
    /** Partially update integrationGitlabAccount */
    gitlabAccountUpdate(
        input: IntegrationsGitlabAccountUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGitlabAccountUpdateResponse>
    /** List integrationPushs */
    push(options?: GeneratedCallOptions): Promise<IntegrationsPushResponse>
    /** Create a new integrationPushSubscribed */
    pushSubscribe(
        input: IntegrationsPushSubscribeRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsPushSubscribeResponse>
    /** Create a new integrationPushTest */
    pushTest(
        input: IntegrationsPushTestRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsPushTestResponse>
    /** Create a new integrationPushUnsubscribed */
    pushUnsubscribe(
        input: IntegrationsPushUnsubscribeRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsPushUnsubscribeResponse>
    /** List integrationWebhookss */
    webhooks(
        options?: GeneratedCallOptions
    ): Promise<IntegrationsWebhooksResponse>
}

export interface IntegrationsGitProvidersNamespace {
    /** Get integrationGitProviderDetail by id */
    get(
        input: IntegrationsGitProvidersGetRequest,
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGitProvidersGetResponse>
    /** List integrationGitProviderss */
    list(
        options?: GeneratedCallOptions
    ): Promise<IntegrationsGitProvidersListResponse>
}

export interface KubernetesNamespace {
    /** Register a cluster */
    create(
        input: KubernetesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<KubernetesCreateResponse>
    /** Clusters the runtime can deploy to */
    list(options?: GeneratedCallOptions): Promise<KubernetesListResponse>
    /** GET /version and record ready/unreachable */
    probe(
        input: KubernetesProbeRequest,
        options?: GeneratedCallOptions
    ): Promise<KubernetesProbeResponse>
    /** Remove a cluster; applied workloads stay in it */
    remove(
        input: KubernetesRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<KubernetesRemoveResponse>
    /** Update a cluster; omit the token to keep the stored one */
    update(
        input: KubernetesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<KubernetesUpdateResponse>
}

export interface LogDrainsNamespace {
    /** Create a new logDrainCreate */
    create(
        input: LogDrainsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<LogDrainsCreateResponse>
    /** Delete logDrainDelete */
    delete(
        input: LogDrainsDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<LogDrainsDeleteResponse>
    /** List logDrainDeliveriess */
    deliveries(
        input?: LogDrainsDeliveriesRequest,
        options?: GeneratedCallOptions
    ): Promise<LogDrainsDeliveriesResponse>
    /** Create a new logDrainFlush */
    flush(
        input?: LogDrainsFlushRequest,
        options?: GeneratedCallOptions
    ): Promise<LogDrainsFlushResponse>
    /** Get logDrainList by id */
    list(options?: GeneratedCallOptions): Promise<LogDrainsListResponse>
    /** Get logDrainStatus by id */
    status(options?: GeneratedCallOptions): Promise<LogDrainsStatusResponse>
    /** Create a new logDrainTest */
    test(
        input: LogDrainsTestRequest,
        options?: GeneratedCallOptions
    ): Promise<LogDrainsTestResponse>
    /** Partially update logDrainUpdate */
    update(
        input: LogDrainsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<LogDrainsUpdateResponse>
}

export interface LogsNamespace {
    /** Read logs across the services a caller can see */
    explore(
        input?: LogsExploreRequest,
        options?: GeneratedCallOptions
    ): Promise<LogsExploreResponse>
}

export interface MaintenanceNamespace {
    /** Create a new attentionMaintenanceCreate */
    create(
        input: MaintenanceCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<MaintenanceCreateResponse>
    /** List attentionMaintenanceOverviews */
    overview(
        input?: MaintenanceOverviewRequest,
        options?: GeneratedCallOptions
    ): Promise<MaintenanceOverviewResponse>
}

export interface MeshNamespace {
    /** Create a new meshDescribeAdmission */
    describe(
        input: MeshDescribeRequest,
        options?: GeneratedCallOptions
    ): Promise<MeshDescribeResponse>
    /** List meshLocals */
    local(options?: GeneratedCallOptions): Promise<MeshLocalResponse>
    /** Create a new meshLookup */
    lookup(
        input: MeshLookupRequest,
        options?: GeneratedCallOptions
    ): Promise<MeshLookupResponse>
    /** List meshPeerss */
    peers(
        input?: MeshPeersRequest,
        options?: GeneratedCallOptions
    ): Promise<MeshPeersResponse>
    /** List meshTopologyStreams */
    topologyStream(
        input?: MeshTopologyStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<MeshTopologyStreamEvent>
}

export interface MeteringNamespace {
    /** List meterings */
    get(
        input?: MeteringGetRequest,
        options?: GeneratedCallOptions
    ): Promise<MeteringGetResponse>
    /** Create a new meteringQuota */
    quotaUpdate(
        input: MeteringQuotaUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<MeteringQuotaUpdateResponse>
}

export interface MetricsNamespace {
    /** Get metricCatalog by id */
    catalog(options?: GeneratedCallOptions): Promise<MetricsCatalogResponse>
    /** Create a new observabilityDashboardCreate */
    dashboardCreate(
        input: MetricsDashboardCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<MetricsDashboardCreateResponse>
    /** Delete observabilityDashboardDelete */
    dashboardDelete(
        input: MetricsDashboardDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<MetricsDashboardDeleteResponse>
    /** List observabilityDashboards */
    dashboards(
        options?: GeneratedCallOptions
    ): Promise<MetricsDashboardsResponse>
    /** Partially update observabilityDashboardUpdate */
    dashboardUpdate(
        input: MetricsDashboardUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<MetricsDashboardUpdateResponse>
    /** List metricSeriess */
    series(
        input: MetricsSeriesRequest,
        options?: GeneratedCallOptions
    ): Promise<MetricsSeriesResponse>
    /** Get metricStoreStatus by id */
    storeStatus(
        options?: GeneratedCallOptions
    ): Promise<MetricsStoreStatusResponse>
    /** Get traceDetail by id */
    traceGet(
        input: MetricsTraceGetRequest,
        options?: GeneratedCallOptions
    ): Promise<MetricsTraceGetResponse>
    /** List traceSearchResults */
    traceSearch(
        input?: MetricsTraceSearchRequest,
        options?: GeneratedCallOptions
    ): Promise<MetricsTraceSearchResponse>
    /** Get traceStoreStatus by id */
    traceStatus(
        options?: GeneratedCallOptions
    ): Promise<MetricsTraceStatusResponse>
}

export interface NetworkNamespace {
    /** Create a new networkTlsCertificateAssignResult */
    assignCertificate(
        input: NetworkAssignCertificateRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkAssignCertificateResponse>
    /** List networkTlsCertificateAssignmentss */
    certificateAssignments(
        options?: GeneratedCallOptions
    ): Promise<NetworkCertificateAssignmentsResponse>
    /** List networkCertificateRenewalAttemptss */
    certificateAttempts(
        input?: NetworkCertificateAttemptsRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCertificateAttemptsResponse>
    /** List networkCertificatess */
    certificates(
        options?: GeneratedCallOptions
    ): Promise<NetworkCertificatesResponse>
    /** Create a new networkCertificateReachabilityCheck */
    checkCertificateReachability(
        input: NetworkCheckCertificateReachabilityRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCheckCertificateReachabilityResponse>
    /** Create a new networkHostnameCheck */
    checkHostname(
        input: NetworkCheckHostnameRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCheckHostnameResponse>
    /** Create a new networkLaneCheck */
    checkLane(
        input: NetworkCheckLaneRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCheckLaneResponse>
    /** Create a new networkOk */
    connectDockerNetwork(
        input: NetworkConnectDockerNetworkRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkConnectDockerNetworkResponse>
    /** Create a new networkDnsProvider */
    createDnsProvider(
        input: NetworkCreateDnsProviderRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCreateDnsProviderResponse>
    /** Create a new networkDnsRecord */
    createDnsRecord(
        input: NetworkCreateDnsRecordRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCreateDnsRecordResponse>
    /** Create a new networkDockerNetworkCreated */
    createDockerNetwork(
        input: NetworkCreateDockerNetworkRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCreateDockerNetworkResponse>
    /** Create a new networkSwarmData */
    createSwarmData(
        input: NetworkCreateSwarmDataRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCreateSwarmDataResponse>
    /** Create a new networkCreatedTunnel */
    createTunnel(
        input: NetworkCreateTunnelRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkCreateTunnelResponse>
    /** Create a new networkOk */
    disconnectDockerNetwork(
        input: NetworkDisconnectDockerNetworkRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkDisconnectDockerNetworkResponse>
    /** List networkDnsProviderss */
    dnsProviders(
        options?: GeneratedCallOptions
    ): Promise<NetworkDnsProvidersResponse>
    /** List networkDnsRecordChecks */
    dnsRecordCheck(
        input: NetworkDnsRecordCheckRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkDnsRecordCheckResponse>
    /** List networkDnsRecordss */
    dnsRecords(
        input: NetworkDnsRecordsRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkDnsRecordsResponse>
    /** List networkDnsZoness */
    dnsZones(
        input: NetworkDnsZonesRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkDnsZonesResponse>
    /** List networkDockerNetworkss */
    dockerNetworks(
        options?: GeneratedCallOptions
    ): Promise<NetworkDockerNetworksResponse>
    /** List networkDomains */
    inspectDomain(
        input: NetworkInspectDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkInspectDomainResponse>
    /** Create a new networkIssueCertificateOutput */
    issueCertificate(
        input: NetworkIssueCertificateRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkIssueCertificateResponse>
    /** List networkTlsCertificatess */
    managedCertificates(
        options?: GeneratedCallOptions
    ): Promise<NetworkManagedCertificatesResponse>
    /** Create a new networkSwarmDataMount */
    mountSwarmData(
        input: NetworkMountSwarmDataRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkMountSwarmDataResponse>
    /** List networkOverviews */
    overview(options?: GeneratedCallOptions): Promise<NetworkOverviewResponse>
    /** Create a new networkOverview */
    pausePublicLane(
        input?: NetworkPausePublicLaneRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkPausePublicLaneResponse>
    /** Create a new networkDomain */
    prepareDomain(
        input: NetworkPrepareDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkPrepareDomainResponse>
    /** Create a new networkReachability */
    probeReachability(
        input?: NetworkProbeReachabilityRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkProbeReachabilityResponse>
    /** List networkPublicIps */
    publicIp(options?: GeneratedCallOptions): Promise<NetworkPublicIpResponse>
    /** List networkReachabilitys */
    reachability(
        options?: GeneratedCallOptions
    ): Promise<NetworkReachabilityResponse>
    /** Create a new networkCertificates */
    refreshCertificates(
        input?: NetworkRefreshCertificatesRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRefreshCertificatesResponse>
    /** Create a new networkOk */
    removeDnsProvider(
        input: NetworkRemoveDnsProviderRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRemoveDnsProviderResponse>
    /** Create a new networkOk */
    removeDnsRecord(
        input: NetworkRemoveDnsRecordRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRemoveDnsRecordResponse>
    /** Create a new networkOk */
    removeDockerNetwork(
        input: NetworkRemoveDockerNetworkRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRemoveDockerNetworkResponse>
    /** Create a new networkSwarmDataRemove */
    removeSwarmData(
        input: NetworkRemoveSwarmDataRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRemoveSwarmDataResponse>
    /** Create a new networkOk */
    removeTunnel(
        input: NetworkRemoveTunnelRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRemoveTunnelResponse>
    /** Create a new networkDnsProvider */
    replaceDnsToken(
        input: NetworkReplaceDnsTokenRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkReplaceDnsTokenResponse>
    /** Create a new networkOverview */
    resumePublicLane(
        input?: NetworkResumePublicLaneRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkResumePublicLaneResponse>
    /** Create a new networkTlsCertificateRevokeResult */
    revokeCertificate(
        input: NetworkRevokeCertificateRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRevokeCertificateResponse>
    /** Create a new networkSwarmDataRotate */
    rotateSwarmData(
        input: NetworkRotateSwarmDataRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkRotateSwarmDataResponse>
    /** Create a new networkOverview */
    servePublicLane(
        input: NetworkServePublicLaneRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkServePublicLaneResponse>
    /** Create a new networkOverview */
    setConsoleVisibility(
        input: NetworkSetConsoleVisibilityRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkSetConsoleVisibilityResponse>
    /** Create a new networkOverview */
    setPrivateLane(
        input: NetworkSetPrivateLaneRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkSetPrivateLaneResponse>
    /** Create a new networkReachability */
    setReachabilityConfig(
        input: NetworkSetReachabilityConfigRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkSetReachabilityConfigResponse>
    /** List networkSwarmDataLists */
    swarmData(options?: GeneratedCallOptions): Promise<NetworkSwarmDataResponse>
    /** Create a new networkOverview */
    teardownPublicLane(
        input?: NetworkTeardownPublicLaneRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkTeardownPublicLaneResponse>
    /** List networkTlsSettingss */
    tlsSettings(
        options?: GeneratedCallOptions
    ): Promise<NetworkTlsSettingsResponse>
    /** List networkTunnelDetails */
    tunnelDetail(
        input: NetworkTunnelDetailRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkTunnelDetailResponse>
    /** List networkTunnelss */
    tunnels(options?: GeneratedCallOptions): Promise<NetworkTunnelsResponse>
    /** Create a new networkSwarmDataMount */
    unmountSwarmData(
        input: NetworkUnmountSwarmDataRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkUnmountSwarmDataResponse>
    /** Create a new networkDnsProvider */
    updateDnsProvider(
        input: NetworkUpdateDnsProviderRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkUpdateDnsProviderResponse>
    /** Create a new networkDnsRecord */
    updateDnsRecord(
        input: NetworkUpdateDnsRecordRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkUpdateDnsRecordResponse>
    /** Create a new networkTlsSettingsUpdateResult */
    updateTlsSettings(
        input: NetworkUpdateTlsSettingsRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkUpdateTlsSettingsResponse>
    /** Create a new networkTlsCertificateUploadResult */
    uploadCertificate(
        input: NetworkUploadCertificateRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkUploadCertificateResponse>
    /** Create a new networkDnsProvider */
    verifyDnsProvider(
        input: NetworkVerifyDnsProviderRequest,
        options?: GeneratedCallOptions
    ): Promise<NetworkVerifyDnsProviderResponse>
}

export interface NotificationsNamespace {
    /** Create a new notificationRouteAck */
    acknowledge(
        input: NotificationsAcknowledgeRequest,
        options?: GeneratedCallOptions
    ): Promise<NotificationsAcknowledgeResponse>
    /** Get notificationRouteAcksView by id */
    acks(options?: GeneratedCallOptions): Promise<NotificationsAcksResponse>
    /** Create a new notificationRouteDigestFlush */
    digestFlush(
        input: NotificationsDigestFlushRequest,
        options?: GeneratedCallOptions
    ): Promise<NotificationsDigestFlushResponse>
    /** Get notificationRouteDigestsView by id */
    digests(
        options?: GeneratedCallOptions
    ): Promise<NotificationsDigestsResponse>
    /** Get notificationPreferencesView by id */
    preferences(
        options?: GeneratedCallOptions
    ): Promise<NotificationsPreferencesResponse>
    /** Create a new notificationRouteCreate */
    routeCreate(
        input: NotificationsRouteCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<NotificationsRouteCreateResponse>
    /** Delete notificationRouteDelete */
    routeDelete(
        input: NotificationsRouteDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<NotificationsRouteDeleteResponse>
    /** Get notificationRoutesView by id */
    routes(options?: GeneratedCallOptions): Promise<NotificationsRoutesResponse>
    /** Partially update notificationRouteUpdate */
    routeUpdate(
        input: NotificationsRouteUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<NotificationsRouteUpdateResponse>
    /** Create a new notificationPreferenceUpdate */
    updatePreferences(
        input: NotificationsUpdatePreferencesRequest,
        options?: GeneratedCallOptions
    ): Promise<NotificationsUpdatePreferencesResponse>
}

export interface OnboardingNamespace {
    /** Create a new onboardingState */
    dismissGuide(
        input: OnboardingDismissGuideRequest,
        options?: GeneratedCallOptions
    ): Promise<OnboardingDismissGuideResponse>
    /** Create a new onboardingState */
    runGuidedStep(
        input: OnboardingRunGuidedStepRequest,
        options?: GeneratedCallOptions
    ): Promise<OnboardingRunGuidedStepResponse>
    /** Create a new healthSweep */
    runHealthSweep(
        input: OnboardingRunHealthSweepRequest,
        options?: GeneratedCallOptions
    ): Promise<OnboardingRunHealthSweepResponse>
    /** List onboardingStates */
    state(options?: GeneratedCallOptions): Promise<OnboardingStateResponse>
}

export interface OnCallNamespace {
    /** Create a new onCallOverrideCreate */
    createOverride(
        input: OnCallCreateOverrideRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallCreateOverrideResponse>
    /** Create a new onCallPolicyCreate */
    createPolicy(
        input: OnCallCreatePolicyRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallCreatePolicyResponse>
    /** Create a new onCallScheduleCreate */
    createSchedule(
        input: OnCallCreateScheduleRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallCreateScheduleResponse>
    /** Delete onCallDelete */
    deleteOverride(
        input: OnCallDeleteOverrideRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallDeleteOverrideResponse>
    /** Delete onCallDelete */
    deletePolicy(
        input: OnCallDeletePolicyRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallDeletePolicyResponse>
    /** Delete onCallDelete */
    deleteSchedule(
        input: OnCallDeleteScheduleRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallDeleteScheduleResponse>
    /** Get onCallOverview by id */
    overview(options?: GeneratedCallOptions): Promise<OnCallOverviewResponse>
    /** Partially update onCallPolicyUpdate */
    updatePolicy(
        input: OnCallUpdatePolicyRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallUpdatePolicyResponse>
    /** Partially update onCallScheduleUpdate */
    updateSchedule(
        input: OnCallUpdateScheduleRequest,
        options?: GeneratedCallOptions
    ): Promise<OnCallUpdateScheduleResponse>
}

export interface OrganizationsNamespace {
    /** List organizationContexts */
    context(
        options?: GeneratedCallOptions
    ): Promise<OrganizationsContextResponse>
    /** Create a new organization */
    create(
        input: OrganizationsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsCreateResponse>
    /** List organizationEffectiveAccesss */
    effectiveAccess(
        input: OrganizationsEffectiveAccessRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsEffectiveAccessResponse>
    /** Create a new organizationInvitation */
    invitationAccept(
        input: OrganizationsInvitationAcceptRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationAcceptResponse>
    /** Create a new organizationInvitation */
    invitationCreate(
        input: OrganizationsInvitationCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationCreateResponse>
    /** Create a new organizationInvitation */
    invitationDecline(
        input: OrganizationsInvitationDeclineRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationDeclineResponse>
    /** Get organizationInvitationPreview by id */
    invitationPreview(
        input: OrganizationsInvitationPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationPreviewResponse>
    /** Create a new organizationInvitation */
    invitationResend(
        input: OrganizationsInvitationResendRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationResendResponse>
    /** Delete organizationInvitation */
    invitationRevoke(
        input: OrganizationsInvitationRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationRevokeResponse>
    /** List organizationInvitations */
    invitations(
        input: OrganizationsInvitationsRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsInvitationsResponse>
    /** List organizations */
    list(options?: GeneratedCallOptions): Promise<OrganizationsListResponse>
    /** Delete organizationMember */
    memberRemove(
        input: OrganizationsMemberRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsMemberRemoveResponse>
    /** List organizationMembers */
    members(
        input: OrganizationsMembersRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsMembersResponse>
    /** Partially update organizationMember */
    memberSetRole(
        input: OrganizationsMemberSetRoleRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsMemberSetRoleResponse>
    /** Delete organization */
    remove(
        input: OrganizationsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsRemoveResponse>
    /** Create a new organizationRoleBinding */
    roleBindingCreate(
        input: OrganizationsRoleBindingCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsRoleBindingCreateResponse>
    /** Delete organizationRoleBinding */
    roleBindingRemove(
        input: OrganizationsRoleBindingRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsRoleBindingRemoveResponse>
    /** List organizationRoleBindings */
    roleBindings(
        input: OrganizationsRoleBindingsRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsRoleBindingsResponse>
    /** Create a new organizationMember */
    transferOwnership(
        input: OrganizationsTransferOwnershipRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsTransferOwnershipResponse>
    /** Partially update organization */
    update(
        input: OrganizationsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<OrganizationsUpdateResponse>
}

export interface PlatformNamespace {
    /** List platformHealths */
    health(options?: GeneratedCallOptions): Promise<PlatformHealthResponse>
    /** List platformOperationalSummarys */
    summary(options?: GeneratedCallOptions): Promise<PlatformSummaryResponse>
}

export interface PreviewsNamespace {
    connections: PreviewsConnectionsNamespace
    /** Get previewsAccess by id */
    access(
        input: PreviewsAccessRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsAccessResponse>
    /** List previewsActionss */
    actions(
        input: PreviewsActionsRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsActionsResponse>
    /** List previewsApprovalss */
    approvals(
        input?: PreviewsApprovalsRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsApprovalsResponse>
    /** Create a new previewsApprovalDecision */
    approve(
        input: PreviewsApproveRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsApproveResponse>
    /** List previewsDependencyBindingss */
    dependencyBindings(
        input: PreviewsDependencyBindingsRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsDependencyBindingsResponse>
    /** Create a new previewsExtend */
    extend(
        input: PreviewsExtendRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsExtendResponse>
    /** Get previewsPreview by id */
    get(
        input: PreviewsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsGetResponse>
    /** List previewsLists */
    list(
        input?: PreviewsListRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsListResponse>
    /** List previewsProtectionBindingss */
    protectionBindings(
        input: PreviewsProtectionBindingsRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsProtectionBindingsResponse>
    /** Create a new previewsOperatorOutcome */
    redeploy(
        input: PreviewsRedeployRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRedeployResponse>
    /** Create a new previewsApprovalDecision */
    reject(
        input: PreviewsRejectRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRejectResponse>
    /** Create a new previewsRemoved */
    remove(
        input: PreviewsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRemoveResponse>
    /** Create a new previewsRemoveBinding */
    removeDependencyBinding(
        input: PreviewsRemoveDependencyBindingRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRemoveDependencyBindingResponse>
    /** Create a new previewsProtectionBindingRemoved */
    removeProtectionBinding(
        input: PreviewsRemoveProtectionBindingRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRemoveProtectionBindingResponse>
    /** Create a new previewsRemoveBinding */
    removeSecretBinding(
        input: PreviewsRemoveSecretBindingRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRemoveSecretBindingResponse>
    /** Create a new previewsOperatorOutcome */
    retry(
        input: PreviewsRetryRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsRetryResponse>
    /** List previewsSecretBindingss */
    secretBindings(
        input: PreviewsSecretBindingsRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsSecretBindingsResponse>
    /** Create a new previewsOperatorOutcome */
    trigger(
        input: PreviewsTriggerRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsTriggerResponse>
    /** Create a new previewsDependencyBinding */
    upsertDependencyBinding(
        input: PreviewsUpsertDependencyBindingRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsUpsertDependencyBindingResponse>
    /** Create a new previewsProtectionBinding */
    upsertProtectionBinding(
        input: PreviewsUpsertProtectionBindingRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsUpsertProtectionBindingResponse>
    /** Create a new previewsSecretBinding */
    upsertSecretBinding(
        input: PreviewsUpsertSecretBindingRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsUpsertSecretBindingResponse>
}

export interface PreviewsConnectionsNamespace {
    /** List previewsBranchess */
    branches(
        input: PreviewsConnectionsBranchesRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsBranchesResponse>
    /** Create a new previewsConnectionSaved */
    create(
        input: PreviewsConnectionsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsCreateResponse>
    /** Get previewsConnection by id */
    get(
        input: PreviewsConnectionsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsGetResponse>
    /** List previewsConnectionss */
    list(
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsListResponse>
    /** Create a new previewsProbe */
    probe(
        input: PreviewsConnectionsProbeRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsProbeResponse>
    /** Create a new previewsWebhookRegistration */
    registerWebhook(
        input: PreviewsConnectionsRegisterWebhookRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsRegisterWebhookResponse>
    /** Create a new previewsConnectionRemoved */
    remove(
        input: PreviewsConnectionsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsRemoveResponse>
    /** List previewsRepositoriess */
    repositories(
        input: PreviewsConnectionsRepositoriesRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsRepositoriesResponse>
    /** Partially update previewsConnectionSaved */
    update(
        input: PreviewsConnectionsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<PreviewsConnectionsUpdateResponse>
}

export interface ProjectsNamespace {
    invitations: ProjectsInvitationsNamespace
    members: ProjectsMembersNamespace
    ownership: ProjectsOwnershipNamespace
    resourceConfig: ProjectsResourceConfigNamespace
    transfer: ProjectsTransferNamespace
    /** Create a new projectDomainAdded */
    addDomain(
        input: ProjectsAddDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsAddDomainResponse>
    /** Create a new projectArchive */
    archive(
        input: ProjectsArchiveRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsArchiveResponse>
    /** Create a new project */
    create(
        input: ProjectsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsCreateResponse>
    /** Get projectDetail by projectId */
    get(
        input: ProjectsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsGetResponse>
    /** List projectLists */
    list(
        input?: ProjectsListRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsListResponse>
    /** Delete projectAck */
    removeDomain(
        input: ProjectsRemoveDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsRemoveDomainResponse>
    /** Create a new projectRestored */
    restore(
        input: ProjectsRestoreRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsRestoreResponse>
    /** Create a new projectDomainVerified */
    verifyDomain(
        input: ProjectsVerifyDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsVerifyDomainResponse>
}

export interface ProjectsInvitationsNamespace {
    /** Create a new projectInvitationAcceptResult */
    accept(
        input: ProjectsInvitationsAcceptRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsInvitationsAcceptResponse>
    /** Create a new projectInvitationIssued */
    create(
        input: ProjectsInvitationsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsInvitationsCreateResponse>
    /** List projectInvitations */
    list(
        input: ProjectsInvitationsListRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsInvitationsListResponse>
    /** Get projectInvitationPreview by token */
    preview(
        input: ProjectsInvitationsPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsInvitationsPreviewResponse>
    /** Delete projectInvitation */
    revoke(
        input: ProjectsInvitationsRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsInvitationsRevokeResponse>
}

export interface ProjectsMembersNamespace {
    /** List projectMembers */
    list(
        input: ProjectsMembersListRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsMembersListResponse>
}

export interface ProjectsOwnershipNamespace {
    /** Create a new projectTransferResult */
    accept(
        input: ProjectsOwnershipAcceptRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsOwnershipAcceptResponse>
    /** Delete projectTransferOffer */
    cancel(
        input: ProjectsOwnershipCancelRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsOwnershipCancelResponse>
    /** Create a new projectTransferOffer */
    decline(
        input: ProjectsOwnershipDeclineRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsOwnershipDeclineResponse>
    /** Get projectTransferOffer by projectId */
    get(
        input: ProjectsOwnershipGetRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsOwnershipGetResponse>
    /** Create a new projectTransferOffer */
    offer(
        input: ProjectsOwnershipOfferRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsOwnershipOfferResponse>
    /** Get projectTransferPreview by projectId */
    preview(
        input: ProjectsOwnershipPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsOwnershipPreviewResponse>
}

export interface ProjectsResourceConfigNamespace {
    /** Get projectResourceConfig by projectId */
    read(
        input: ProjectsResourceConfigReadRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsResourceConfigReadResponse>
    /** Partially update projectResourceConfig */
    update(
        input: ProjectsResourceConfigUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsResourceConfigUpdateResponse>
}

export interface ProjectsTransferNamespace {
    /** Create a new projectTransferReport */
    clone(
        input: ProjectsTransferCloneRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsTransferCloneResponse>
    /** Get projectTransferExport by projectId */
    export(
        input: ProjectsTransferExportRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsTransferExportResponse>
    /** Create a new projectTransferReport */
    import(
        input: ProjectsTransferImportRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsTransferImportResponse>
    /** Create a new projectTransferReport */
    moveGroup(
        input: ProjectsTransferMoveGroupRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsTransferMoveGroupResponse>
    /** Create a new projectTransferReport */
    moveService(
        input: ProjectsTransferMoveServiceRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsTransferMoveServiceResponse>
    /** Create a new projectTransferReport */
    previewImport(
        input: ProjectsTransferPreviewImportRequest,
        options?: GeneratedCallOptions
    ): Promise<ProjectsTransferPreviewImportResponse>
}

export interface ProvisioningNamespace {
    /** List provisioningValidationss */
    accountValidations(
        input: ProvisioningAccountValidationsRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningAccountValidationsResponse>
    /** Create a new provisioningAdoptServer */
    adoptServer(
        input: ProvisioningAdoptServerRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningAdoptServerResponse>
    /** Create a new provisioningAccount */
    createAccount(
        input: ProvisioningCreateAccountRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningCreateAccountResponse>
    /** Create a new provisioningServer */
    createServer(
        input: ProvisioningCreateServerRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningCreateServerResponse>
    /** Create a new provisioningAccount */
    deleteAccount(
        input: ProvisioningDeleteAccountRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningDeleteAccountResponse>
    /** Create a new provisioningServer */
    destroyServer(
        input: ProvisioningDestroyServerRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningDestroyServerResponse>
    /** List provisioningOptionss */
    options(
        input: ProvisioningOptionsRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningOptionsResponse>
    /** List provisioningOverviews */
    overview(
        options?: GeneratedCallOptions
    ): Promise<ProvisioningOverviewResponse>
    /** Create a new provisioningReconcile */
    reconcile(
        input: ProvisioningReconcileRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningReconcileResponse>
    /** Create a new provisioningAccount */
    updateAccount(
        input: ProvisioningUpdateAccountRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningUpdateAccountResponse>
    /** Create a new provisioningValidation */
    validateAccount(
        input: ProvisioningValidateAccountRequest,
        options?: GeneratedCallOptions
    ): Promise<ProvisioningValidateAccountResponse>
}

export interface RegistriesNamespace {
    /** Get registryCheck by id */
    check(
        input: RegistriesCheckRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesCheckResponse>
    /** Create a new registry */
    create(
        input: RegistriesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesCreateResponse>
    /** Get registryDependants by id */
    dependants(
        input: RegistriesDependantsRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesDependantsResponse>
    /** Create a new embeddedRegistry */
    embeddedDisable(
        input: RegistriesEmbeddedDisableRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesEmbeddedDisableResponse>
    /** Create a new embeddedRegistry */
    embeddedEnable(
        input: RegistriesEmbeddedEnableRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesEmbeddedEnableResponse>
    /** Create a new embeddedRegistryRotation */
    embeddedRotate(
        input: RegistriesEmbeddedRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesEmbeddedRotateResponse>
    /** Get embeddedRegistry by id */
    embeddedStatus(
        options?: GeneratedCallOptions
    ): Promise<RegistriesEmbeddedStatusResponse>
    /** Create a new embeddedRegistryConnection */
    embeddedTest(
        input: RegistriesEmbeddedTestRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesEmbeddedTestResponse>
    /** List registryLists */
    list(options?: GeneratedCallOptions): Promise<RegistriesListResponse>
    /** List registryManifests */
    manifest(
        input: RegistriesManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesManifestResponse>
    /** Delete registryRemove */
    remove(
        input: RegistriesRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesRemoveResponse>
    /** List registryRepositoriess */
    repositories(
        input: RegistriesRepositoriesRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesRepositoriesResponse>
    /** List registryTagss */
    tags(
        input: RegistriesTagsRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesTagsResponse>
    /** Partially update registryRow */
    update(
        input: RegistriesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<RegistriesUpdateResponse>
}

export interface ReleasesNamespace {
    policy: ReleasesPolicyNamespace
    /** Get releaseActionCentre by id */
    actionCentre(
        input: ReleasesActionCentreRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesActionCentreResponse>
    /** List releaseApprovalss */
    approvals(
        options?: GeneratedCallOptions
    ): Promise<ReleasesApprovalsResponse>
    /** Create a new releaseApprove */
    approve(
        input: ReleasesApproveRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesApproveResponse>
    /** Create a new releaseBreakGlass */
    breakGlass(
        input: ReleasesBreakGlassRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesBreakGlassResponse>
    /** Create a new releaseCanary */
    canary(
        input: ReleasesCanaryRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesCanaryResponse>
    /** Create a new releaseCancel */
    cancel(
        input: ReleasesCancelRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesCancelResponse>
    /** Create a new releaseSetCreate */
    createSet(
        input: ReleasesCreateSetRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesCreateSetResponse>
    /** Get releaseDiagnose by id */
    diagnose(
        input: ReleasesDiagnoseRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesDiagnoseResponse>
    /** Create a new releaseDryRun */
    dryRun(
        input: ReleasesDryRunRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesDryRunResponse>
    /** Get releaseDetail by id */
    get(
        input: ReleasesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesGetResponse>
    /** Get releaseSetGet by releaseSetId */
    getSet(
        input: ReleasesGetSetRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesGetSetResponse>
    /** List releaseInsightss */
    insights(
        input?: ReleasesInsightsRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesInsightsResponse>
    /** List releaseInsightsCsvs */
    insightsCsv(
        input?: ReleasesInsightsCsvRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesInsightsCsvResponse>
    /** List releaseLists */
    list(
        input?: ReleasesListRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesListResponse>
    /** List releaseSetLists */
    listSets(
        input?: ReleasesListSetsRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesListSetsResponse>
    /** Get releaseLogs by id */
    logs(
        input: ReleasesLogsRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesLogsResponse>
    /** Get releaseLogsFile by id */
    logsDownload(
        input: ReleasesLogsDownloadRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesLogsDownloadResponse>
    /** List releaseLogStreams */
    logStream(
        input: ReleasesLogStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<ReleasesLogStreamEvent>
    /** Get releasePassport by id */
    passport(
        input: ReleasesPassportRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPassportResponse>
    /** Create a new releasePreviewDestroy */
    previewDestroy(
        input: ReleasesPreviewDestroyRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPreviewDestroyResponse>
    /** Create a new releasePreviewExtend */
    previewExtend(
        input: ReleasesPreviewExtendRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPreviewExtendResponse>
    /** List releasePreviewLists */
    previews(
        input?: ReleasesPreviewsRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPreviewsResponse>
    /** Create a new releaseProbe */
    probe(
        input: ReleasesProbeRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesProbeResponse>
    /** Create a new releasePromote */
    promote(
        input: ReleasesPromoteRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPromoteResponse>
    /** List releaseQueueDeadLetterss */
    queueDeadLetters(
        input?: ReleasesQueueDeadLettersRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesQueueDeadLettersResponse>
    /** Create a new releaseQueueReplay */
    queueReplayDeadLetter(
        input: ReleasesQueueReplayDeadLetterRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesQueueReplayDeadLetterResponse>
    /** List releaseQueueSnapshots */
    queueSnapshot(
        input?: ReleasesQueueSnapshotRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesQueueSnapshotResponse>
    /** Update an existing releaseQueuePolicy */
    queueUpdateRetryPolicy(
        input: ReleasesQueueUpdateRetryPolicyRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesQueueUpdateRetryPolicyResponse>
    /** Create a new releaseRedeploy */
    redeploy(
        input: ReleasesRedeployRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRedeployResponse>
    /** Get releaseRedeployPlan by id */
    redeployPlan(
        input: ReleasesRedeployPlanRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRedeployPlanResponse>
    /** Create a new releaseReject */
    reject(
        input: ReleasesRejectRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRejectResponse>
    /** Create a new releaseReplay */
    replay(
        input: ReleasesReplayRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesReplayResponse>
    /** Create a new releaseRetry */
    retry(
        input: ReleasesRetryRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRetryResponse>
    /** Create a new releaseRollback */
    rollback(
        input: ReleasesRollbackRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRollbackResponse>
    /** Create a new releaseRollbackFromManifest */
    rollbackFromManifest(
        input: ReleasesRollbackFromManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRollbackFromManifestResponse>
    /** Create a new releaseSetRollback */
    rollbackSet(
        input: ReleasesRollbackSetRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesRollbackSetResponse>
    /** Create a new releaseScaleApply */
    scaleApply(
        input: ReleasesScaleApplyRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesScaleApplyResponse>
    /** Create a new releaseScalePreview */
    scalePreview(
        input: ReleasesScalePreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesScalePreviewResponse>
    /** Get releaseTimeline by id */
    timeline(
        input: ReleasesTimelineRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesTimelineResponse>
    /** Get releaseTimelineCompare by id */
    timelineCompare(
        input: ReleasesTimelineCompareRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesTimelineCompareResponse>
    /** Create a new releaseTrigger */
    trigger(
        input: ReleasesTriggerRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesTriggerResponse>
}

export interface ReleasesPolicyNamespace {
    /** Read a service release policy (secrets redacted) */
    read(
        input: ReleasesPolicyReadRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPolicyReadResponse>
    /** Replace a service release policy (version-guarded) */
    write(
        input: ReleasesPolicyWriteRequest,
        options?: GeneratedCallOptions
    ): Promise<ReleasesPolicyWriteResponse>
}

export interface RequestsNamespace {
    /** Get requestsDetail by id */
    detail(
        input: RequestsDetailRequest,
        options?: GeneratedCallOptions
    ): Promise<RequestsDetailResponse>
    /** List requestss */
    get(
        input?: RequestsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<RequestsGetResponse>
    /** List requestsStreams */
    stream(
        input?: RequestsStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<RequestsStreamEvent>
}

export interface RunbooksNamespace {
    /** Create a new runbookRun */
    approve(
        input: RunbooksApproveRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksApproveResponse>
    /** Create a new runbookRun */
    cancel(
        input: RunbooksCancelRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksCancelResponse>
    /** Create a new runbook */
    create(
        input: RunbooksCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksCreateResponse>
    /** Delete runbook */
    delete(
        input: RunbooksDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksDeleteResponse>
    /** Get runbook by id */
    get(
        input: RunbooksGetRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksGetResponse>
    /** Get runbookRunDetail by runId */
    getRun(
        input: RunbooksGetRunRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksGetRunResponse>
    /** List runbooks */
    list(
        input?: RunbooksListRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksListResponse>
    /** List runbookActions */
    listActions(
        input: RunbooksListActionsRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksListActionsResponse>
    /** List runbookRuns */
    listRuns(
        input: RunbooksListRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksListRunsResponse>
    /** Create a new runbookRun */
    reject(
        input: RunbooksRejectRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksRejectResponse>
    /** Update an existing runbookAction */
    replaceActions(
        input: RunbooksReplaceActionsRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksReplaceActionsResponse>
    /** Create a new runbookRun */
    trigger(
        input: RunbooksTriggerRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksTriggerResponse>
    /** Partially update runbook */
    update(
        input: RunbooksUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<RunbooksUpdateResponse>
}

export interface RuntimeAppNamespace {
    health: RuntimeAppHealthNamespace
    peer: RuntimeAppPeerNamespace
    usage: RuntimeAppUsageNamespace
    workloadCredentials: RuntimeAppWorkloadCredentialsNamespace
    /** Create a new runtimeAppPolicyCreate */
    create(
        input: RuntimeAppCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppCreateResponse>
    /** Delete runtimeAppPolicyDelete */
    delete(
        input: RuntimeAppDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppDeleteResponse>
    /** List runtimeAppPolicyLists */
    list(
        input?: RuntimeAppListRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppListResponse>
    /** Partially update runtimeAppPolicyUpdate */
    update(
        input: RuntimeAppUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppUpdateResponse>
}

export interface RuntimeAppHealthNamespace {
    /** List runtimeAppHealthHistorys */
    history(
        input: RuntimeAppHealthHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppHealthHistoryResponse>
}

export interface RuntimeAppPeerNamespace {
    /** Create a new runtimeAppPeerGrant */
    create(
        input: RuntimeAppPeerCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppPeerCreateResponse>
    /** List runtimeAppPeerGrantLists */
    list(
        input?: RuntimeAppPeerListRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppPeerListResponse>
    /** Create a new runtimeAppPeerGrant */
    revoke(
        input: RuntimeAppPeerRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppPeerRevokeResponse>
}

export interface RuntimeAppUsageNamespace {
    /** List runtimeAppUsages */
    get(
        input?: RuntimeAppUsageGetRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppUsageGetResponse>
}

export interface RuntimeAppWorkloadCredentialsNamespace {
    /** Get runtimeAppWorkloadCredentialInspect by credentialId */
    inspect(
        input: RuntimeAppWorkloadCredentialsInspectRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppWorkloadCredentialsInspectResponse>
    /** List runtimeAppWorkloadCredentialLists */
    list(
        input?: RuntimeAppWorkloadCredentialsListRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppWorkloadCredentialsListResponse>
    /** Create a new runtimeAppWorkloadCredentialRevoke */
    revoke(
        input: RuntimeAppWorkloadCredentialsRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppWorkloadCredentialsRevokeResponse>
    /** Create a new runtimeAppWorkloadCredentialRotate */
    rotate(
        input: RuntimeAppWorkloadCredentialsRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppWorkloadCredentialsRotateResponse>
}

export interface RuntimeAppGovernanceNamespace {
    audit: RuntimeAppGovernanceAuditNamespace
    quotaPolicies: RuntimeAppGovernanceQuotaPoliciesNamespace
    /** List bffRuntimeGovernanceQuotaEffectives */
    quotaEffective(
        input?: RuntimeAppGovernanceQuotaEffectiveRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceQuotaEffectiveResponse>
}

export interface RuntimeAppGovernanceAuditNamespace {
    checkpoints: RuntimeAppGovernanceAuditCheckpointsNamespace
    retention: RuntimeAppGovernanceAuditRetentionNamespace
    /** Create a new bffRuntimeGovernanceAuditExport */
    export(
        input: RuntimeAppGovernanceAuditExportRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditExportResponse>
    /** Create a new bffRuntimeGovernanceAuditVerify */
    verify(
        input: RuntimeAppGovernanceAuditVerifyRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditVerifyResponse>
}

export interface RuntimeAppGovernanceAuditCheckpointsNamespace {
    /** Create a new bffRuntimeGovernanceAuditCheckpointCreate */
    create(
        input: RuntimeAppGovernanceAuditCheckpointsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditCheckpointsCreateResponse>
    /** List bffRuntimeGovernanceAuditCheckpointss */
    list(
        input?: RuntimeAppGovernanceAuditCheckpointsListRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditCheckpointsListResponse>
}

export interface RuntimeAppGovernanceAuditRetentionNamespace {
    /** Create a new bffRuntimeGovernanceAuditRetentionApply */
    apply(
        input: RuntimeAppGovernanceAuditRetentionApplyRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditRetentionApplyResponse>
    /** List bffRuntimeGovernanceAuditRetentionPolicys */
    policyGet(
        input?: RuntimeAppGovernanceAuditRetentionPolicyGetRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditRetentionPolicyGetResponse>
    /** Create a new bffRuntimeGovernanceAuditRetentionPolicySet */
    policySet(
        input: RuntimeAppGovernanceAuditRetentionPolicySetRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditRetentionPolicySetResponse>
    /** List bffRuntimeGovernanceAuditRetentionStatss */
    stats(
        input?: RuntimeAppGovernanceAuditRetentionStatsRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceAuditRetentionStatsResponse>
}

export interface RuntimeAppGovernanceQuotaPoliciesNamespace {
    /** Create a new bffRuntimeGovernanceQuota */
    create(
        input: RuntimeAppGovernanceQuotaPoliciesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceQuotaPoliciesCreateResponse>
    /** Delete bffRuntimeGovernanceQuotaDelete */
    delete(
        input: RuntimeAppGovernanceQuotaPoliciesDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceQuotaPoliciesDeleteResponse>
    /** Get bffRuntimeGovernanceQuota by id */
    get(
        input: RuntimeAppGovernanceQuotaPoliciesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceQuotaPoliciesGetResponse>
    /** List bffRuntimeGovernanceQuotaLists */
    list(
        input?: RuntimeAppGovernanceQuotaPoliciesListRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceQuotaPoliciesListResponse>
    /** Partially update bffRuntimeGovernanceQuota */
    update(
        input: RuntimeAppGovernanceQuotaPoliciesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<RuntimeAppGovernanceQuotaPoliciesUpdateResponse>
}

export interface SavedViewsNamespace {
    /** Save a view, replacing the filters of a same-named view */
    create(
        input: SavedViewsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsCreateResponse>
    /** Favourite a resource */
    favouriteCreate(
        input: SavedViewsFavouriteCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsFavouriteCreateResponse>
    /** The caller’s favourite resources */
    favouriteList(
        options?: GeneratedCallOptions
    ): Promise<SavedViewsFavouriteListResponse>
    /** Remove a favourite resource */
    favouriteRemove(
        input: SavedViewsFavouriteRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsFavouriteRemoveResponse>
    /** Toggle a favourite */
    favouriteToggle(
        input: SavedViewsFavouriteToggleRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsFavouriteToggleResponse>
    /** Saved views visible to the caller for one screen */
    list(
        input?: SavedViewsListRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsListResponse>
    /** The caller’s recent resources, newest first */
    recentList(
        input?: SavedViewsRecentListRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsRecentListResponse>
    /** Record that the caller opened a resource */
    recordRecent(
        input: SavedViewsRecordRecentRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsRecordRecentResponse>
    /** Delete a saved view */
    remove(
        input: SavedViewsRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsRemoveResponse>
    /** Remove a recent resource */
    removeRecent(
        input: SavedViewsRemoveRecentRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsRemoveRecentResponse>
    /** Rename a saved view or replace its filters */
    update(
        input: SavedViewsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<SavedViewsUpdateResponse>
}

export interface SearchNamespace {
    /** List searchs */
    get(
        input?: SearchGetRequest,
        options?: GeneratedCallOptions
    ): Promise<SearchGetResponse>
}

export interface SecretRotationNamespace {
    leases: SecretRotationLeasesNamespace
    policies: SecretRotationPoliciesNamespace
    /** Read the scheduler lease and staleness */
    health(
        options?: GeneratedCallOptions
    ): Promise<SecretRotationHealthResponse>
}

export interface SecretRotationLeasesNamespace {
    /** Reveal the one-time credential of a lease (refused after the first reveal) */
    reveal(
        input: SecretRotationLeasesRevealRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationLeasesRevealResponse>
}

export interface SecretRotationPoliciesNamespace {
    /** Create a scheduled rotation policy */
    create(
        input: SecretRotationPoliciesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesCreateResponse>
    /** Delete a policy and revoke its live lease */
    delete(
        input: SecretRotationPoliciesDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesDeleteResponse>
    /** Read one rotation policy */
    get(
        input: SecretRotationPoliciesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesGetResponse>
    /** Read the leases issued for a policy */
    leases(
        input: SecretRotationPoliciesLeasesRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesLeasesResponse>
    /** List rotation policies */
    list(
        input?: SecretRotationPoliciesListRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesListResponse>
    /** Rotate once now, through the same engine the clock uses */
    rotateNow(
        input: SecretRotationPoliciesRotateNowRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesRotateNowResponse>
    /** Read the rotation run ledger */
    runs(
        input: SecretRotationPoliciesRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesRunsResponse>
    /** Update a rotation policy (re-arms the next due time) */
    update(
        input: SecretRotationPoliciesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretRotationPoliciesUpdateResponse>
}

export interface SecretsProvidersNamespace {
    platformSecrets: SecretsProvidersPlatformSecretsNamespace
    /** Delete secretsProviderDeleted */
    delete(
        input: SecretsProvidersDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersDeleteResponse>
    /** Get secretsProvider by id */
    get(
        input: SecretsProvidersGetRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersGetResponse>
    /** Create a new secretsProviderKeyPreview */
    keys(
        input: SecretsProvidersKeysRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersKeysResponse>
    /** List secretsProviderLists */
    list(options?: GeneratedCallOptions): Promise<SecretsProvidersListResponse>
    /** Create a new secretsProvider */
    rotate(
        input: SecretsProvidersRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersRotateResponse>
    /** Get secretsProviderHealth by id */
    status(
        input: SecretsProvidersStatusRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersStatusResponse>
    /** Create a new secretsProviderHealth */
    test(
        input: SecretsProvidersTestRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersTestResponse>
    /** Create a new secretsProvider */
    upsert(
        input: SecretsProvidersUpsertRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersUpsertResponse>
}

export interface SecretsProvidersPlatformSecretsNamespace {
    /** Create a new platformSecret */
    create(
        input: SecretsProvidersPlatformSecretsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsCreateResponse>
    /** Delete platformSecretDelete */
    delete(
        input: SecretsProvidersPlatformSecretsDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsDeleteResponse>
    /** Get platformSecret by secretId */
    get(
        input: SecretsProvidersPlatformSecretsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsGetResponse>
    /** Get platformSecretHistory by id */
    history(
        input: SecretsProvidersPlatformSecretsHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsHistoryResponse>
    /** List platformSecretLists */
    list(
        input?: SecretsProvidersPlatformSecretsListRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsListResponse>
    /** Create a new platformSecretReveal */
    reveal(
        input: SecretsProvidersPlatformSecretsRevealRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsRevealResponse>
    /** Create a new platformSecret */
    rotate(
        input: SecretsProvidersPlatformSecretsRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsRotateResponse>
    /** Update an existing platformSecret */
    update(
        input: SecretsProvidersPlatformSecretsUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<SecretsProvidersPlatformSecretsUpdateResponse>
}

export interface ServiceBuildNamespace {
    /** Create a deployment rule */
    createTrigger(
        input: ServiceBuildCreateTriggerRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildCreateTriggerResponse>
    /** Delete a deployment rule */
    deleteTrigger(
        input: ServiceBuildDeleteTriggerRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildDeleteTriggerResponse>
    /** Build settings and deployment rules of a service */
    overview(
        input: ServiceBuildOverviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildOverviewResponse>
    /** Build and release runs of a service, newest first */
    runs(
        input: ServiceBuildRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildRunsResponse>
    /** Save the build settings of a service */
    save(
        input: ServiceBuildSaveRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildSaveResponse>
    /** Deployment rules the project applies to this service */
    triggers(
        input: ServiceBuildTriggersRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildTriggersResponse>
    /** Update a deployment rule */
    updateTrigger(
        input: ServiceBuildUpdateTriggerRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceBuildUpdateTriggerResponse>
}

export interface ServiceHealthNamespace {
    /** Processes, port mappings and containers of a service */
    components(
        input: ServiceHealthComponentsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceHealthComponentsResponse>
    /** Declared health check, current container health and recent outcomes */
    health(
        input: ServiceHealthHealthRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceHealthHealthResponse>
}

export interface ServiceObservabilityNamespace {
    /** Get serviceObservabilityLogs by serviceId */
    logs(
        input: ServiceObservabilityLogsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceObservabilityLogsResponse>
    /** Get serviceObservabilityLogsHistory by serviceId */
    logsHistory(
        input: ServiceObservabilityLogsHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceObservabilityLogsHistoryResponse>
    /** List serviceObservabilityLogsStreams */
    logsStream(
        input: ServiceObservabilityLogsStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<ServiceObservabilityLogsStreamEvent>
    /** Get serviceObservabilityMetrics by serviceId */
    metrics(
        input: ServiceObservabilityMetricsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceObservabilityMetricsResponse>
    /** Get serviceObservabilityMetricsHistory by serviceId */
    metricsHistory(
        input: ServiceObservabilityMetricsHistoryRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceObservabilityMetricsHistoryResponse>
    /** List serviceObservabilityMetricsStreams */
    metricsStream(
        input: ServiceObservabilityMetricsStreamRequest,
        options?: GeneratedCallOptions
    ): AsyncIterable<ServiceObservabilityMetricsStreamEvent>
    /** List serviceObservabilityTraceQuerys */
    traceQuery(
        input: ServiceObservabilityTraceQueryRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceObservabilityTraceQueryResponse>
}

export interface ServiceRuntimeNamespace {
    /** Redeploy the release in force to apply saved environment changes (no build) */
    applyEnvironmentChanges(
        input: ServiceRuntimeApplyEnvironmentChangesRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeApplyEnvironmentChangesResponse>
    /** Get serviceRuntimeVolumeBackups by serviceId */
    backups(
        input: ServiceRuntimeBackupsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeBackupsResponse>
    /** Create a new serviceRuntimeCheckImageUpdate */
    checkImageUpdate(
        input: ServiceRuntimeCheckImageUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeCheckImageUpdateResponse>
    /** Create a new serviceRuntimeCopyVolumeBackup */
    copyBackup(
        input: ServiceRuntimeCopyBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeCopyBackupResponse>
    /** Create a new serviceRuntimeCreateVolumeBackup */
    createBackup(
        input: ServiceRuntimeCreateBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeCreateBackupResponse>
    /** Delete serviceRuntimeDeleteVolumeBackup */
    deleteBackup(
        input: ServiceRuntimeDeleteBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeDeleteBackupResponse>
    /** Get serviceRuntimeDownloadVolumeBackup by serviceId */
    downloadBackup(
        input: ServiceRuntimeDownloadBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeDownloadBackupResponse>
    /** Create a new serviceRuntimeDrillVolumeBackup */
    drillBackup(
        input: ServiceRuntimeDrillBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeDrillBackupResponse>
    /** Get serviceRuntimeImageUpdate by serviceId */
    imageUpdate(
        input: ServiceRuntimeImageUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeImageUpdateResponse>
    /** Get serviceRuntimeOverview by serviceId */
    overview(
        input: ServiceRuntimeOverviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeOverviewResponse>
    /** Get serviceRuntimePlacement by serviceId */
    placement(
        input: ServiceRuntimePlacementRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimePlacementResponse>
    /** Create a new serviceRuntimeRestart */
    restart(
        input: ServiceRuntimeRestartRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeRestartResponse>
    /** Create a new serviceRuntimeRestoreVolumeBackup */
    restoreBackup(
        input: ServiceRuntimeRestoreBackupRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeRestoreBackupResponse>
    /** Partially update serviceRuntimeSave */
    save(
        input: ServiceRuntimeSaveRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeSaveResponse>
    /** Create a new serviceRuntimeScale */
    scale(
        input: ServiceRuntimeScaleRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeScaleResponse>
    /** Partially update serviceRuntimeSleep */
    sleepPreview(
        input: ServiceRuntimeSleepPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeSleepPreviewResponse>
    /** Get serviceRuntimeVolumes by serviceId */
    volumes(
        input: ServiceRuntimeVolumesRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeVolumesResponse>
    /** Create a new serviceRuntimeWake */
    wakePreview(
        input: ServiceRuntimeWakePreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ServiceRuntimeWakePreviewResponse>
}

export interface ServicesNamespace {
    composeReview: ServicesComposeReviewNamespace
    importConfig: ServicesImportConfigNamespace
    schedules: ServicesSchedulesNamespace
    /** Add a declared service dependency */
    addDependency(
        input: ServicesAddDependencyRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesAddDependencyResponse>
    /** Apply an edited manifest (idempotent, ordered) */
    applyManifest(
        input: ServicesApplyManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesApplyManifestResponse>
    /** Create a new servicesVariablesImportApply */
    applyVariablesImport(
        input: ServicesApplyVariablesImportRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesApplyVariablesImportResponse>
    /** Create a new servicesDomainAttach */
    attachDomain(
        input: ServicesAttachDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesAttachDomainResponse>
    /** Service catalog rows: owner, health and declared dependencies */
    catalog(
        input?: ServicesCatalogRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesCatalogResponse>
    /** Create a new servicesCreate */
    create(
        input: ServicesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesCreateResponse>
    /** Create or rotate a service deploy hook */
    createDeployHook(
        input: ServicesCreateDeployHookRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesCreateDeployHookResponse>
    /** Create a new servicesVariableWrite */
    createVariable(
        input: ServicesCreateVariableRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesCreateVariableResponse>
    /** Create a new servicesVariablesDelete */
    deleteVariables(
        input: ServicesDeleteVariablesRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesDeleteVariablesResponse>
    /** Declared service dependencies (namespace-aware) */
    dependencies(
        input: ServicesDependenciesRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesDependenciesResponse>
    /** Resolved dependency graph (order, waves, gating) */
    dependencyGraph(
        input: ServicesDependencyGraphRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesDependencyGraphResponse>
    /** Read a service deploy hook (never returns the token) */
    deployHook(
        input: ServicesDeployHookRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesDeployHookResponse>
    /** Delete servicesUpdate */
    detachDomain(
        input: ServicesDetachDomainRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesDetachDomainResponse>
    /** Get servicesEnvironments by serviceId */
    environments(
        input: ServicesEnvironmentsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesEnvironmentsResponse>
    /** Explain why a setting has its value */
    explainSetting(
        input: ServicesExplainSettingRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesExplainSettingResponse>
    /** Get services by serviceId */
    get(
        input: ServicesGetRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesGetResponse>
    /** Drift: repository config vs the running service, and the release in force vs the saved environment config */
    historyDrift(
        input: ServicesHistoryDriftRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesHistoryDriftResponse>
    /** Dashboard config revisions of a service (newest first) */
    historyRevisions(
        input: ServicesHistoryRevisionsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesHistoryRevisionsResponse>
    /** List serviceLists */
    list(
        input?: ServicesListRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesListResponse>
    /** Read the project manifest as YAML */
    manifest(
        input: ServicesManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesManifestResponse>
    /** Change service settings (validated, etag-guarded) */
    patchSettings(
        input: ServicesPatchSettingsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesPatchSettingsResponse>
    /** Diff an edited manifest (no effects) */
    previewManifest(
        input: ServicesPreviewManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesPreviewManifestResponse>
    /** Create a new servicesVariablesDeletePreview */
    previewVariableDelete(
        input: ServicesPreviewVariableDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesPreviewVariableDeleteResponse>
    /** Create a new servicesVariablesImportPreview */
    previewVariablesImport(
        input: ServicesPreviewVariablesImportRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesPreviewVariablesImportResponse>
    /** Delete servicesUpdate */
    remove(
        input: ServicesRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRemoveResponse>
    /** Remove a declared service dependency */
    removeDependency(
        input: ServicesRemoveDependencyRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRemoveDependencyResponse>
    /** Delete servicesVariableWrite */
    removeVariable(
        input: ServicesRemoveVariableRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRemoveVariableResponse>
    /** Restore a config revision (appends a new revision) */
    restoreRevision(
        input: ServicesRestoreRevisionRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRestoreRevisionResponse>
    /** Preview a revision restore: exact keys, field diff and skipped secrets (no effects) */
    restoreRevisionPreview(
        input: ServicesRestoreRevisionPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRestoreRevisionPreviewResponse>
    /** Field-level diff between a revision and its parent */
    revisionDiff(
        input: ServicesRevisionDiffRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRevisionDiffResponse>
    /** Revoke a service deploy hook */
    revokeDeployHook(
        input: ServicesRevokeDeployHookRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRevokeDeployHookResponse>
    /** Create a new servicesVariableWrite */
    rotateVariable(
        input: ServicesRotateVariableRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesRotateVariableResponse>
    /** Processes of the containers that report a port */
    servicePortProcesses(
        input: ServicesServicePortProcessesRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesServicePortProcessesResponse>
    /** Ports of a service: declared on its row, detected on its containers */
    servicePorts(
        input: ServicesServicePortsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesServicePortsResponse>
    /** Read a service settings with provenance */
    settings(
        input: ServicesSettingsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSettingsResponse>
    /** Predict a settings change before saving */
    settingsImpact(
        input: ServicesSettingsImpactRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSettingsImpactResponse>
    /** Partially update servicesUpdate */
    update(
        input: ServicesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesUpdateResponse>
    /** Update a declared service dependency */
    updateDependency(
        input: ServicesUpdateDependencyRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesUpdateDependencyResponse>
    /** Partially update servicesVariableWrite */
    updateVariable(
        input: ServicesUpdateVariableRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesUpdateVariableResponse>
    /** Get servicesVariables by environmentId */
    variables(
        input: ServicesVariablesRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesVariablesResponse>
}

export interface ServicesComposeReviewNamespace {
    /** Accept a compose read as the reviewed baseline */
    apply(
        input: ServicesComposeReviewApplyRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesComposeReviewApplyResponse>
    /** Compose review of a service: status, baseline and pending diff */
    get(
        input: ServicesComposeReviewGetRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesComposeReviewGetResponse>
    /** Record a compose read for review (never moves the baseline) */
    plan(
        input: ServicesComposeReviewPlanRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesComposeReviewPlanResponse>
}

export interface ServicesImportConfigNamespace {
    /** Apply a reviewed import through the project manifest plan/apply surface */
    apply(
        input: ServicesImportConfigApplyRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesImportConfigApplyResponse>
    /** Read a provider configuration with an API token (optional) */
    live(
        input: ServicesImportConfigLiveRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesImportConfigLiveResponse>
    /** Preview a provider file as deployer.yaml (no token, no effects) */
    preview(
        input: ServicesImportConfigPreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesImportConfigPreviewResponse>
}

export interface ServicesSchedulesNamespace {
    /** Create a new serviceSchedule */
    create(
        input: ServicesSchedulesCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesCreateResponse>
    /** List serviceScheduleLists */
    list(
        input: ServicesSchedulesListRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesListResponse>
    /** Create a new serviceSchedule */
    pause(
        input: ServicesSchedulesPauseRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesPauseResponse>
    /** Delete serviceSchedule */
    remove(
        input: ServicesSchedulesRemoveRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesRemoveResponse>
    /** Create a new serviceSchedule */
    resume(
        input: ServicesSchedulesResumeRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesResumeResponse>
    /** Get serviceScheduleRunDetail by runId */
    run(
        input: ServicesSchedulesRunRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesRunResponse>
    /** Get serviceScheduleRunLogs by runId */
    runLogs(
        input: ServicesSchedulesRunLogsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesRunLogsResponse>
    /** Create a new serviceScheduleRun */
    runNow(
        input: ServicesSchedulesRunNowRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesRunNowResponse>
    /** Get serviceScheduleRun by id */
    runs(
        input: ServicesSchedulesRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesRunsResponse>
    /** Partially update serviceSchedule */
    update(
        input: ServicesSchedulesUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesUpdateResponse>
    /** Create a new serviceScheduleValidation */
    validate(
        input: ServicesSchedulesValidateRequest,
        options?: GeneratedCallOptions
    ): Promise<ServicesSchedulesValidateResponse>
}

export interface SettingsNamespace {
    /** Create a new settingAccountDelete */
    accountDelete(
        input: SettingsAccountDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsAccountDeleteResponse>
    /** List settingAccountExports */
    accountExport(
        options?: GeneratedCallOptions
    ): Promise<SettingsAccountExportResponse>
    /** List settingAccounts */
    accountGet(
        options?: GeneratedCallOptions
    ): Promise<SettingsAccountGetResponse>
    /** Create a new settingAppInstance */
    appInstanceRevoke(
        input: SettingsAppInstanceRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsAppInstanceRevokeResponse>
    /** Create a new settingDatabaseTest */
    databaseTest(
        input: SettingsDatabaseTestRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsDatabaseTestResponse>
    /** Create a new settingManagedWeb */
    managedWebOrigin(
        input: SettingsManagedWebOriginRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsManagedWebOriginResponse>
    /** Create a new settingManagedWeb */
    managedWebRestart(
        input?: SettingsManagedWebRestartRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsManagedWebRestartResponse>
    /** Create a new settingManagedWeb */
    managedWebToggle(
        input?: SettingsManagedWebToggleRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsManagedWebToggleResponse>
    /** Create a new settingManagedWeb */
    managedWebTunnelDisable(
        input?: SettingsManagedWebTunnelDisableRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsManagedWebTunnelDisableResponse>
    /** Create a new settingManagedWeb */
    managedWebTunnelEnable(
        input: SettingsManagedWebTunnelEnableRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsManagedWebTunnelEnableResponse>
    /** Create a new settingNodeConfig */
    nodeConfigUpdate(
        input: SettingsNodeConfigUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsNodeConfigUpdateResponse>
    /** List settingNodes */
    nodeGet(options?: GeneratedCallOptions): Promise<SettingsNodeGetResponse>
    /** List settingSecretss */
    secretsGet(
        options?: GeneratedCallOptions
    ): Promise<SettingsSecretsGetResponse>
    /** Create a new settingRetire */
    secretsRetire(
        input: SettingsSecretsRetireRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsSecretsRetireResponse>
    /** Create a new settingRotate */
    secretsRotate(
        input?: SettingsSecretsRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<SettingsSecretsRotateResponse>
    /** List settingStoreds */
    secretsStored(
        options?: GeneratedCallOptions
    ): Promise<SettingsSecretsStoredResponse>
    /** List settingStepUps */
    stepUpGet(
        options?: GeneratedCallOptions
    ): Promise<SettingsStepUpGetResponse>
}

export interface StatusPageNamespace {
    /** Synthetic check state, uptime and certificate facts */
    checks(
        input: StatusPageChecksRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageChecksResponse>
    /** Confirm a status page subscription */
    confirmSubscription(
        input: StatusPageConfirmSubscriptionRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageConfirmSubscriptionResponse>
    /** Get statusPage by id */
    get(
        input: StatusPageGetRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageGetResponse>
    /** Open a persisted incident */
    incidentCreate(
        input: StatusPageIncidentCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageIncidentCreateResponse>
    /** Persisted incidents and their updates for a root */
    incidentsList(
        input: StatusPageIncidentsListRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageIncidentsListResponse>
    /** Append an incident update and notify subscribers */
    incidentUpdateCreate(
        input: StatusPageIncidentUpdateCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageIncidentUpdateCreateResponse>
    /** Clear the public cache and audit a publish/unpublish */
    invalidate(
        input: StatusPageInvalidateRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageInvalidateResponse>
    /** The visitor projection with the unsaved draft applied */
    preview(
        input: StatusPagePreviewRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPagePreviewResponse>
    /** Ask fleet to run the synthetic checks now */
    refreshChecks(
        input: StatusPageRefreshChecksRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageRefreshChecksResponse>
    /** Enable or disable a service synthetic check */
    setCheck(
        input: StatusPageSetCheckRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageSetCheckResponse>
    /** Subscribe to a published status page */
    subscribe(
        input: StatusPageSubscribeRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageSubscribeResponse>
    /** Unsubscribe from a status page */
    unsubscribe(
        input: StatusPageUnsubscribeRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageUnsubscribeResponse>
    /** Validate and reserve the status page address */
    validate(
        input: StatusPageValidateRequest,
        options?: GeneratedCallOptions
    ): Promise<StatusPageValidateResponse>
}

export interface StorageNamespace {
    credentials: StorageCredentialsNamespace
    policy: StoragePolicyNamespace
}

export interface StorageCredentialsNamespace {
    /** List the credential ledger (never a secret) */
    list(
        input: StorageCredentialsListRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageCredentialsListResponse>
    /** Record a non-current access key id as revoked */
    revoke(
        input: StorageCredentialsRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageCredentialsRevokeResponse>
    /** Replace the live bucket credential through the runtime issuer */
    rotate(
        input: StorageCredentialsRotateRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageCredentialsRotateResponse>
}

export interface StoragePolicyNamespace {
    /** Remove the bucket access policy (the row is kept as history) */
    delete(
        input: StoragePolicyDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<StoragePolicyDeleteResponse>
    /** Read the recorded bucket access policy */
    get(
        input: StoragePolicyGetRequest,
        options?: GeneratedCallOptions
    ): Promise<StoragePolicyGetResponse>
    /** Apply and record a bucket access policy */
    put(
        input: StoragePolicyPutRequest,
        options?: GeneratedCallOptions
    ): Promise<StoragePolicyPutResponse>
}

export interface StorageBucketsNamespace {
    cors: StorageBucketsCorsNamespace
    lifecycle: StorageBucketsLifecycleNamespace
    /** Create a managed bucket */
    create(
        input: StorageBucketsCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsCreateResponse>
    /** Delete a bucket, optionally emptying it first */
    delete(
        input: StorageBucketsDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsDeleteResponse>
    /** Read a managed bucket (never the sealed credential) */
    get(
        input: StorageBucketsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsGetResponse>
    /** Probe the backend bucket and record the derived status */
    health(
        input: StorageBucketsHealthRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsHealthResponse>
    /** List managed object-storage buckets */
    list(
        input?: StorageBucketsListRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsListResponse>
    /** Measure a bucket now and store a usage sample */
    measure(
        input: StorageBucketsMeasureRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsMeasureResponse>
    /** Measure every measurable bucket (operator) */
    measureAll(
        input: StorageBucketsMeasureAllRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsMeasureAllResponse>
    /** Presign a GET URL */
    presignGet(
        input: StorageBucketsPresignGetRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsPresignGetResponse>
    /** Presign a PUT URL */
    presignPut(
        input: StorageBucketsPresignPutRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsPresignPutResponse>
    /** Read the latest totals and the measurement history */
    usage(
        input: StorageBucketsUsageRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsUsageResponse>
}

export interface StorageBucketsCorsNamespace {
    /** Remove the bucket CORS configuration */
    delete(
        input: StorageBucketsCorsDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsCorsDeleteResponse>
    /** Read the bucket CORS configuration */
    get(
        input: StorageBucketsCorsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsCorsGetResponse>
    /** Replace the bucket CORS configuration */
    put(
        input: StorageBucketsCorsPutRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsCorsPutResponse>
}

export interface StorageBucketsLifecycleNamespace {
    /** Remove the bucket lifecycle configuration */
    delete(
        input: StorageBucketsLifecycleDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsLifecycleDeleteResponse>
    /** Read the bucket lifecycle/retention configuration */
    get(
        input: StorageBucketsLifecycleGetRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsLifecycleGetResponse>
    /** Replace the bucket lifecycle/retention configuration */
    put(
        input: StorageBucketsLifecyclePutRequest,
        options?: GeneratedCallOptions
    ): Promise<StorageBucketsLifecyclePutResponse>
}

export interface SystemNamespace {
    /** List systemInfos */
    info(options?: GeneratedCallOptions): Promise<SystemInfoResponse>
}

export interface TemplateNamespace {
    /** Create a new templateVersionMigrationApply */
    applyVersionMigration(
        input: TemplateApplyVersionMigrationRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateApplyVersionMigrationResponse>
    /** List templateBrowseCatalogues */
    browseCatalogue(
        input?: TemplateBrowseCatalogueRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateBrowseCatalogueResponse>
    /** List templateCatalogues */
    catalogue(
        input?: TemplateCatalogueRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateCatalogueResponse>
    /** Create a new deploymentTemplate */
    create(
        input: TemplateCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateCreateResponse>
    /** Create a new templateRegistrySource */
    createRegistrySource(
        input: TemplateCreateRegistrySourceRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateCreateRegistrySourceResponse>
    /** Delete deploymentTemplate */
    delete(
        input: TemplateDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateDeleteResponse>
    /** Delete templateRegistrySource */
    deleteRegistrySource(
        input: TemplateDeleteRegistrySourceRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateDeleteRegistrySourceResponse>
    /** Create a new templateDetail */
    detail(
        input: TemplateDetailRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateDetailResponse>
    /** Create a new templateRegistryManifestImport */
    importRegistryManifest(
        input: TemplateImportRegistryManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateImportRegistryManifestResponse>
    /** Create a new templateInstallation */
    install(
        input: TemplateInstallRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateInstallResponse>
    /** List templateRegistryEventLists */
    listRegistryEvents(
        input?: TemplateListRegistryEventsRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateListRegistryEventsResponse>
    /** List templateRegistryManifestLists */
    listRegistryManifests(
        options?: GeneratedCallOptions
    ): Promise<TemplateListRegistryManifestsResponse>
    /** List templateRegistrySourceLists */
    listRegistrySources(
        options?: GeneratedCallOptions
    ): Promise<TemplateListRegistrySourcesResponse>
    /** List templateRolloutLists */
    listRollouts(
        input?: TemplateListRolloutsRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateListRolloutsResponse>
    /** Create a new templateVersionMigrationPreview */
    previewVersionMigration(
        input: TemplatePreviewVersionMigrationRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplatePreviewVersionMigrationResponse>
    /** Create a new templateRegistryPublish */
    publishRegistryManifest(
        input: TemplatePublishRegistryManifestRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplatePublishRegistryManifestResponse>
    /** Create a new templateRollout */
    rolloutVersion(
        input: TemplateRolloutVersionRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateRolloutVersionResponse>
    /** Create a new templateVerification */
    runVerification(
        input: TemplateRunVerificationRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateRunVerificationResponse>
    /** Create a new templateRegistrySyncSource */
    syncRegistrySource(
        input: TemplateSyncRegistrySourceRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateSyncRegistrySourceResponse>
    /** Update an existing deploymentTemplate */
    update(
        input: TemplateUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateUpdateResponse>
    /** Update an existing templateRegistrySource */
    updateRegistrySource(
        input: TemplateUpdateRegistrySourceRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateUpdateRegistrySourceResponse>
    /** Create a new templateParametersValidation */
    validateParameters(
        input: TemplateValidateParametersRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateValidateParametersResponse>
    /** Create a new templateRegistryVerify */
    verifyRegistrySignature(
        input: TemplateVerifyRegistrySignatureRequest,
        options?: GeneratedCallOptions
    ): Promise<TemplateVerifyRegistrySignatureResponse>
}

export interface UpgradeNamespace {
    /** Create a new upgradeApply */
    apply(
        input: UpgradeApplyRequest,
        options?: GeneratedCallOptions
    ): Promise<UpgradeApplyResponse>
    /** Create a new upgradeBegin */
    begin(
        input: UpgradeBeginRequest,
        options?: GeneratedCallOptions
    ): Promise<UpgradeBeginResponse>
    /** Create a new upgradePlan */
    plan(
        input: UpgradePlanRequest,
        options?: GeneratedCallOptions
    ): Promise<UpgradePlanResponse>
    /** Create a new upgradePreflight */
    preflight(
        input: UpgradePreflightRequest,
        options?: GeneratedCallOptions
    ): Promise<UpgradePreflightResponse>
    /** Create a new upgradeRollback */
    rollback(
        input: UpgradeRollbackRequest,
        options?: GeneratedCallOptions
    ): Promise<UpgradeRollbackResponse>
    /** List upgradeRunss */
    runs(
        input?: UpgradeRunsRequest,
        options?: GeneratedCallOptions
    ): Promise<UpgradeRunsResponse>
    /** List upgradeStatuss */
    status(options?: GeneratedCallOptions): Promise<UpgradeStatusResponse>
    /** List upgradeUpdatess */
    updates(options?: GeneratedCallOptions): Promise<UpgradeUpdatesResponse>
}

export interface UploadsNamespace {
    /** Get uploadsArchiveGet by archiveId */
    get(
        input: UploadsGetRequest,
        options?: GeneratedCallOptions
    ): Promise<UploadsGetResponse>
}

export interface UsageNamespace {
    /** List usageGets */
    get(
        input?: UsageGetRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageGetResponse>
    /** Create a new usageReportDelete */
    reportDelete(
        input: UsageReportDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageReportDeleteResponse>
    /** Create a new usageReportFile */
    reportFile(
        input: UsageReportFileRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageReportFileResponse>
    /** Create a new usageReportGenerate */
    reportGenerate(
        input: UsageReportGenerateRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageReportGenerateResponse>
    /** Create a new usageScheduleCreate */
    scheduleCreate(
        input: UsageScheduleCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageScheduleCreateResponse>
    /** Create a new usageScheduleDelete */
    scheduleDelete(
        input: UsageScheduleDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageScheduleDeleteResponse>
    /** Create a new usageScheduleUpdate */
    scheduleUpdate(
        input: UsageScheduleUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<UsageScheduleUpdateResponse>
}

export interface WebhooksNamespace {
    /** Create a new webhookCreate */
    create(
        input: WebhooksCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksCreateResponse>
    /** Delete webhookDelete */
    delete(
        input: WebhooksDeleteRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksDeleteResponse>
    /** List webhookDeliveriess */
    deliveries(
        input?: WebhooksDeliveriesRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksDeliveriesResponse>
    /** Get webhookDelivery by id */
    delivery(
        input: WebhooksDeliveryRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksDeliveryResponse>
    /** Get webhookList by id */
    list(options?: GeneratedCallOptions): Promise<WebhooksListResponse>
    /** Create a new webhookRedeliver */
    redeliver(
        input: WebhooksRedeliverRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksRedeliverResponse>
    /** Create a new webhookRotateSecret */
    rotateSecret(
        input: WebhooksRotateSecretRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksRotateSecretResponse>
    /** Create a new webhookTest */
    test(
        input: WebhooksTestRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksTestResponse>
    /** Partially update webhookUpdate */
    update(
        input: WebhooksUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<WebhooksUpdateResponse>
}

export interface WorkloadIdentityNamespace {
    /** Register a workload identity */
    create(
        input: WorkloadIdentityCreateRequest,
        options?: GeneratedCallOptions
    ): Promise<WorkloadIdentityCreateResponse>
    /** Exchange an OIDC token for a short-lived scoped API key */
    exchange(
        input: WorkloadIdentityExchangeRequest,
        options?: GeneratedCallOptions
    ): Promise<WorkloadIdentityExchangeResponse>
    /** OIDC workload identities */
    list(options?: GeneratedCallOptions): Promise<WorkloadIdentityListResponse>
    /** Revoke a workload identity */
    revoke(
        input: WorkloadIdentityRevokeRequest,
        options?: GeneratedCallOptions
    ): Promise<WorkloadIdentityRevokeResponse>
    /** Update a workload identity */
    update(
        input: WorkloadIdentityUpdateRequest,
        options?: GeneratedCallOptions
    ): Promise<WorkloadIdentityUpdateResponse>
}

/**
 * Examples (illustrative; adapt the operation name to this client):
 *
 * ```ts
 * import { GeneratedDeployerClient } from './client'
 *
 * // API-key auth: Bearer plus x-api-key for dk_ keys.
 * const byKey = new GeneratedDeployerClient({
 *   baseUrl: 'https://deployer.example.com',
 *   auth: { kind: 'apiKey', token: 'dk_live_example' },
 * })
 * const first = await byKey.access.audit.export({})
 *
 * // Session-cookie auth: the cookie passes through, and browser
 * // cookies are included by fetch.
 * const bySession = new GeneratedDeployerClient({
 *   baseUrl: 'https://deployer.example.com',
 *   auth: { kind: 'sessionCookie', cookie: 'better-auth.session_token=…' },
 * })
 * const second = await bySession.access.audit.list({})
 * ```
 */
