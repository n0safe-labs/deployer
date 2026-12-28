export type { WorkloadPrincipal, WorkloadScope } from './workload-principal'
export { WorkloadSecretUnavailable } from './workload-secret-unavailable'
export {
    mergeAcceptedWorkloadSecrets,
    verifyWorkloadToken,
    WorkloadTokenVerifier,
} from './workload-token-verifier'
export type {
    WorkloadAuthError,
    WorkloadTokenVerifierShape,
} from './workload-token-verifier'
export { requireWorkloadScope } from './require-workload-scope'
