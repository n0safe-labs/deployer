/**
 * Edge functions — `/edge`.
 *
 * The runtime owns the definition, the version snapshots and the deploy/rollback
 * ledger. These procedures are the screen's surface and are deliberately the
 * runtime's own contract: the BFF forwards the caller and reshapes nothing, so
 * the console cannot drift from what the runtime actually sent to a provider.
 *
 * Re-exported through this package (not the runtime barrel) so dashboard types
 * and the oRPC client speak one contract. The BFF contract barrel is a handoff
 * item in `docs/feature-wave/B10-edge-cdn-integration.md`.
 */
export {
    edgeFunctionContract as edgeContract,
    edgeFunctionCreateBodySchema,
    edgeFunctionCreateContract,
    edgeFunctionDeleteContract,
    edgeFunctionDeployActionSchema,
    edgeFunctionDeployContract,
    edgeFunctionDeploymentOutcomeSchema,
    edgeFunctionDeploymentResultSchema,
    edgeFunctionDeploymentSchema,
    edgeFunctionDeploymentsContract,
    edgeFunctionDeploymentsSchema,
    edgeFunctionDomainSchema,
    edgeFunctionEnvRefSchema,
    edgeFunctionGetContract,
    edgeFunctionListContract,
    edgeFunctionListSchema,
    edgeFunctionReasonCodeSchema,
    edgeFunctionRollbackBodySchema,
    edgeFunctionRollbackContract,
    edgeFunctionRouteSchema,
    edgeFunctionRuntimeSchema,
    edgeFunctionSchema,
    edgeFunctionSourceKindSchema,
    edgeFunctionUpdateBodySchema,
    edgeFunctionUpdateContract,
    edgeFunctionVersionSchema,
    edgeFunctionVersionsContract,
    edgeFunctionVersionsSchema,
} from '@deployer/runtime-contracts/modules/edge'

export type {
    EdgeFunction,
    EdgeFunctionContract as EdgeContract,
    EdgeFunctionCreateBody,
    EdgeFunctionDeployAction,
    EdgeFunctionDeployment,
    EdgeFunctionDeploymentOutcome,
    EdgeFunctionDeploymentResult,
    EdgeFunctionDeployments,
    EdgeFunctionEnvRef,
    EdgeFunctionList,
    EdgeFunctionReasonCode,
    EdgeFunctionRollbackBody,
    EdgeFunctionRuntime,
    EdgeFunctionSourceKind,
    EdgeFunctionUpdateBody,
    EdgeFunctionVersion,
    EdgeFunctionVersions,
} from '@deployer/runtime-contracts/modules/edge'
