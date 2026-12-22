/**
 * Authorization for the whole stack: one catalog, one pure decision, one declaration helper.
 *
 * This entry is dependency-free on purpose (no Effect, no oRPC, no Nest, no React) so the **web app** imports exactly the
 * same vocabulary as the API: a capability check in a component cannot disagree with the server's because both read
 * `PERMISSIONS`, `BUNDLES` and `SYSTEM_ROLES` from here. The Effect service and the oRPC gate live in
 * `@deployer/nest-effect/authz`, which only the server loads.
 */
export {
    BUNDLES,
    PERMISSIONS,
    ROLE_RANK,
    SYSTEM_ROLES,
    SYSTEM_ROLES_TABLE,
    capabilitiesOfRole,
    isPermission,
    roleGrants,
    type BundleName,
    type Permission,
    type PermissionDefinition,
    type Risk,
    type ScopeKind,
    type SystemRole,
} from './definition'
export { can, conditionFailure, conditionRefusal, decide } from './evaluate'
export {
    conditionFromStoredGrant,
    conditionSummary,
    conditionViolation,
    evaluateCondition,
    parseStoredGrantCondition,
    type StoredConditionColumns,
    type StoredGrantCondition,
} from './conditions'
export {
    catalogIssues,
    catalogSnapshot,
    grantablePermissions,
    isDelegable,
    isMutating,
    isSystemOnly,
    type CatalogIssue,
} from './catalog'
export {
    CUSTOM_ROLE_LIMIT,
    checkCustomRole,
    contentHash,
    extraPermissions,
    notAbove,
    roleContentHash,
    subsetVerdict,
    systemRoleSeedRows,
    type CustomRoleDraft,
    type CustomRoleRefusal,
    type CustomRoleScope,
    type SubsetVerdict,
    type SystemRoleSeedRow,
} from './custom-roles'
export {
    ROLE_SCOPES,
    assignmentScopeApplies,
    effectivePermissions,
    isPermissionAllowedAtScope,
    isRoleScope,
    normalizeRoleScope,
    permissionsAllowedAtScope,
    permissionsRefusedAtScope,
    roleScopeOfKind,
    scopeKindOfRoleScope,
    type AssignmentScope,
    type EffectivePermissions,
    type RoleScope,
    type ScopedRoleGrant,
} from './custom-role-scope/custom-role-scope'
export {
    GROUP_ROLE_ORDER,
    GROUP_ROLE_RANK,
    canAssignGroupRole,
    groupGrantPermissions,
    groupRoleToProjectRole,
    highestGroupRole,
    isGroupRole,
    resolveGroupEffectiveAccess,
    resolveGroupGrantChain,
    type EffectiveGroupAccess,
    type GroupChainNode,
    type GroupGrantChainNode,
    type GroupGrantChainResolution,
    type GroupGrantEntry,
    type GroupGrantRecord,
    type GroupRole,
} from './group-access/group-access'
export {
    generateAuthzSeed,
    renderSeedReport,
    type SeedGrant,
    type SeedInput,
    type SeedReport,
    type SeedResult,
    type SeedRole,
} from './seed'
export {
    permissionsInRoles,
    rankInRoles,
    roleTable,
    type RoleDefinition,
    type RoleRow,
    type RoleTable,
} from './roles/roles'
export {
    PLATFORM_ROLE_ORDER,
    isPlatformAdministrator,
    platformRoleRank,
    refuseAdminAction,
    refuseRoleGrant,
    type HierarchyRefusal,
    type PlatformRoleName,
} from './hierarchy/hierarchy'
export { cappedApiKeyRole } from './api-key-ceiling/api-key-ceiling'
export {
    apiKeyCredential,
    credentialAllows,
    credentialCeilingOf,
    credentialRoleOfMetadata,
    credentialScopeOfMetadata,
    permissionsOfStatement,
} from './api-key-ceiling/api-key-ceiling'
export {
    AuthzDenied,
    PLATFORM_SCOPE,
    type AccessDeclaration,
    type AccessRequirement,
    type Actor,
    type CapabilitySet,
    type Condition,
    type ConditionRefusal,
    type ConditionVerdict,
    type Decision,
    type EnvironmentKind,
    type Facts,
    type GrantCondition,
    type GrantConditionKind,
    type PermissionViolation,
    type PermissionViolationCode,
    type Scope,
    type TypedGrantConditionKind,
} from './types'
export {
    STEP_UP_WINDOW_SECONDS,
    isCriticalStepUp,
    type StepUpMethod,
} from './step-up'
export {
    signElevationGrant,
    verifyElevationGrant,
    type ElevationGrantInput,
    type ElevationGrantPayload,
    type VerifyElevationGrantOptions,
} from './elevation-grant'
export {
    allCeiling,
    actorFromSession,
    anonymousActor,
    ceilingRefusal,
    credentialScopeCovers,
    effectiveCredentialPermissions,
    intersectCeilings,
    meshMemberActor,
    mfaPolicyApplies,
    mfaPolicyRefusal,
    mfaSatisfies,
    riskRank,
    setupClaimActor,
    systemActor,
    webhookActor,
    withCeiling,
    type Aal,
    type ActorRef,
    type Assurance,
    type AuthenticatedActor,
    type Ceiling,
    type CredentialConstraint,
    type CredentialKind,
    type CredentialScope,
    type MfaMethods,
    type MfaPolicy,
    type MfaPolicyFactor,
    type PrincipalKind,
} from './actor/actor'
export {
    IMPERSONATION_TTL_SECONDS,
    canImpersonate,
    type ImpersonationRefusal,
} from './impersonation/impersonation'
