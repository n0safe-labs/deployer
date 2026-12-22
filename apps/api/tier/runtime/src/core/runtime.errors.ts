import { domainError } from '@n0safe-labs/effect-core'

/** Something the caller named does not exist. `reason` is a sentence written for the client. */
export class RuntimeNotFound extends domainError(
    'RuntimeNotFound',
    'not_found'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The input, or the state it meets, breaks a rule. `reason` is a sentence written for the client. */
export class RuntimeInvalid extends domainError(
    'RuntimeInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Which project quota a request would exceed. */
export type RuntimeQuotaResource =
    'cpu' | 'memory' | 'replicas' | 'services' | 'storage' | 'deploys'

/**
 * A request exceeds a project/service quota. Separate from `RuntimeInvalid` so a
 * client can tell "this value is malformed" (fix the request) from "this value is
 * over the operator's limit" (delete something or ask an admin to raise it). The
 * numbers travel with the refusal; `reason` is the sentence the screen shows.
 */
export class RuntimeQuotaExceeded extends domainError(
    'RuntimeQuotaExceeded',
    'conflict'
)<{
    readonly resource: RuntimeQuotaResource
    readonly requested: number
    readonly limit: number
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The request collides with existing state. `reason` is a sentence written for the client. */
export class RuntimeConflict extends domainError(
    'RuntimeConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * DEPLOY-008/DEPLOY-096: a deployment was refused by the saved configuration — a paused
 * environment, a disabled service↔environment link, or (for provider-driven triggers) a disabled
 * auto-deploy / webhook / auto-sync / untracked branch. `code` is what a client switches on; the
 * `reason` is the sentence it shows. Deliberately a conflict: nothing is wrong with the request,
 * the target refuses work in its current state.
 */
export type DeploymentRefusalCode =
    | 'environment_not_found'
    | 'environment_inactive'
    | 'environment_link_disabled'
    | 'auto_deploy_disabled'
    | 'webhook_disabled'
    | 'auto_sync_disabled'
    | 'branch_not_tracked'
    | 'watch_paths_unmatched'
    | 'freeze_window'
    | 'maintenance_window'
    | 'deployment_policy_invalid'
    | 'approval_policy_unsatisfiable'
    | 'service_draft'

export class DeploymentRefused extends domainError(
    'DeploymentRefused',
    'conflict'
)<{
    readonly code: DeploymentRefusalCode
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The actor may not do this. `reason` is a sentence written for the client. */
export class RuntimeForbidden extends domainError(
    'RuntimeForbidden',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
