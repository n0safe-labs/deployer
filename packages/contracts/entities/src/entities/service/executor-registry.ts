import type {
    ServiceProviderType,
    ServiceRunnerType,
} from '@deployer/contracts-common'

import type {
    DeploymentBuilderKind,
    DeploymentProviderKind,
} from '../deployment/kinds.schema'
import type { RuntimeRunnerKind } from '../deployment/runtime-runner-options.schema'

/**
 * PROJ-041 — the one place that says what a saved service actually runs as.
 *
 * The service entity stores two vocabularies of its own (`serviceRunnerTypeSchema`
 * for `builderId`, `serviceProviderTypeSchema` for `providerId`) that were invented
 * before the deploy pipeline existed and never matched the runtime's provider /
 * builder / runner kinds. Nothing mapped them: `builderId: 'kubernetes'` read back
 * fine and then deployed as an ordinary docker container, and `builderId: 'static'`
 * reached a runner no builder produces an image for.
 *
 * Every stored value is classified here, once, with a total record (`satisfies`
 * over the enum): adding an id without deciding its execution is a compile error.
 *
 *  - `executable` — the runtime can run it. `builder`/`runner`/`provider` are the
 *    kinds the plan resolves to; `builder`/`runner` `null` means "let the pipeline
 *    decide" (auto-detected Dockerfile builder, and the platform runner default:
 *    swarm on a swarm, else docker). `aliasOf` names another id with exactly this
 *    execution — the form offers the canonical id only, but a stored alias stays
 *    valid.
 *  - `unavailable` — no executor exists. The write path refuses it and the picker
 *    must not offer it; `reason` is the operator-facing why.
 */
export type ServiceExecutionMapping<Id extends string, Kinds> =
    | ({ readonly status: 'executable'; readonly aliasOf: Id | null } & Kinds)
    | { readonly status: 'unavailable'; readonly reason: string }

export type ServiceRunnerExecution = ServiceExecutionMapping<
    ServiceRunnerType,
    {
        readonly builder: DeploymentBuilderKind | null
        readonly runner: RuntimeRunnerKind | null
    }
>

export type ServiceProviderExecution = ServiceExecutionMapping<
    ServiceProviderType,
    { readonly provider: DeploymentProviderKind | null }
>

export const SERVICE_RUNNER_EXECUTIONS = {
    manual: {
        status: 'executable',
        builder: null,
        runner: null,
        aliasOf: null,
    },
    compose: {
        status: 'executable',
        builder: 'docker_compose',
        runner: 'docker_compose',
        aliasOf: null,
    },
    orchestrator: {
        status: 'executable',
        builder: 'docker_compose',
        runner: 'docker_compose',
        aliasOf: 'compose',
    },
    static: {
        status: 'unavailable',
        reason: 'No static builder exists yet (DEPLOY-039): the static runner would be handed no image to serve.',
    },
    kubernetes: {
        status: 'unavailable',
        reason: 'No Kubernetes runner is registered; a service saved with it would deploy as a docker container.',
    },
    nomad: {
        status: 'unavailable',
        reason: 'No Nomad runner is registered; a service saved with it would deploy as a docker container.',
    },
    'worker-runtime': {
        status: 'unavailable',
        reason: 'No worker runtime is registered; a service saved with it would deploy as a docker container.',
    },
    mock: {
        status: 'unavailable',
        reason: 'Mocks are a preview-resolution mode, not a deployable runner; nothing starts one.',
    },
} satisfies Record<ServiceRunnerType, ServiceRunnerExecution>

export const SERVICE_PROVIDER_EXECUTIONS = {
    github: { status: 'executable', provider: 'github', aliasOf: null },
    gitlab: { status: 'executable', provider: 'gitlab', aliasOf: null },
    'container-registry': {
        status: 'executable',
        provider: 'custom',
        aliasOf: null,
    },
    // A per-deployment bundle is resolved as a prebuilt image, exactly like a
    // registry image; the picker offers the registry provider only.
    'artifact-bundle': {
        status: 'executable',
        provider: 'custom',
        aliasOf: 'container-registry',
    },
    // No source resolver of its own: it falls back to the repository URL path,
    // which is the github source. Alias, not a kind.
    manual: { status: 'executable', provider: 'github', aliasOf: 'github' },
    bitbucket: {
        status: 'unavailable',
        reason: 'No Bitbucket source provider is registered (DEPLOY-036); the deploy refuses the source.',
    },
} satisfies Record<ServiceProviderType, ServiceProviderExecution>

export function serviceRunnerExecution(
    id: ServiceRunnerType
): ServiceRunnerExecution {
    return SERVICE_RUNNER_EXECUTIONS[id]
}

export function serviceProviderExecution(
    id: ServiceProviderType
): ServiceProviderExecution {
    return SERVICE_PROVIDER_EXECUTIONS[id]
}

/** Why the deploy pipeline cannot run this runner id, or `null` when it can. */
export function serviceRunnerUnavailableReason(
    id: ServiceRunnerType
): string | null {
    const execution = serviceRunnerExecution(id)
    return execution.status === 'unavailable' ? execution.reason : null
}

/** Why the deploy pipeline cannot resolve this provider id, or `null` when it can. */
export function serviceProviderUnavailableReason(
    id: ServiceProviderType
): string | null {
    const execution = serviceProviderExecution(id)
    return execution.status === 'unavailable' ? execution.reason : null
}

/**
 * Whether the create/edit form should offer this runner: an id with an executor,
 * named canonically (an alias shares the canonical id's execution, so offering both
 * asks the user to choose between two names for one thing).
 */
export function isServiceRunnerOffered(id: ServiceRunnerType): boolean {
    const execution = serviceRunnerExecution(id)
    return execution.status === 'executable' && execution.aliasOf === null
}

/** The same rule for the source provider: executable and canonical. */
export function isServiceProviderOffered(id: ServiceProviderType): boolean {
    const execution = serviceProviderExecution(id)
    return execution.status === 'executable' && execution.aliasOf === null
}
