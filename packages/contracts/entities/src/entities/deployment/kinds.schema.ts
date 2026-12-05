/**
 * Deployment vocabulary — SSOT for the provider, builder and runner kinds the
 * runtime dispatches on.
 *
 * These three lists used to live in the state-machine service of
 * `apps/api/shared`, which is why nothing outside the API could tell which
 * value had an executor: the UI offered `kubernetes`/`nomad`/`mock`, the
 * service contract stored them, and the deploy pipeline silently degraded them.
 * They live here now, next to `RUNTIME_RUNNER_KINDS`, so contracts, services,
 * the web app and the specs can all read the same list.
 */
import z from 'zod/v4'

import { RUNTIME_RUNNER_KINDS } from './runtime-runner-options.schema'

export { RUNTIME_RUNNER_KINDS }

export const DEPLOYMENT_PROVIDER_KINDS = [
    'github',
    'gitlab',
    'gitea',
    'bitbucket',
    'upload',
    'custom',
] as const
export const deploymentProviderKindSchema = z.enum(DEPLOYMENT_PROVIDER_KINDS)
export type DeploymentProviderKind = z.infer<
    typeof deploymentProviderKindSchema
>

export const DEPLOYMENT_BUILDER_KINDS = [
    'dockerfile',
    'docker_compose',
    'nixpacks',
    'buildpack',
    'railpack',
    'static',
    'external',
] as const
export const deploymentBuilderKindSchema = z.enum(DEPLOYMENT_BUILDER_KINDS)
export type DeploymentBuilderKind = z.infer<typeof deploymentBuilderKindSchema>

/**
 * The runner kinds are the runtime's own list (`RUNTIME_RUNNER_KINDS`): a second
 * hand-written copy is how `swarm` stayed rejected by the trigger contract while
 * the registry ran it.
 */
export const deploymentRunnerKindSchema = z.enum(RUNTIME_RUNNER_KINDS)
export type DeploymentRunnerKind = z.infer<typeof deploymentRunnerKindSchema>
