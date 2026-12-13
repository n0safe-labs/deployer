import type {
    ServiceProviderType,
    ServiceRunnerType,
} from '@deployer/contracts-common'
import { SERVICE_RUNNER_TYPES } from '@deployer/contracts-common'
import {
    providerConfigSchemaById,
    runnerConfigSchemaById,
    serviceConfigFilesInputSchema,
    servicePatchesInputSchema,
    servicePortMappingsSchema,
    serviceProcessesSchema,
    serviceSidecarsInputSchema,
    serviceTopologyIssues,
    serviceProviderUnavailableReason,
    serviceRunnerUnavailableReason,
} from '@deployer/contracts-entities'

/**
 * PROJ-040: a saved service config is the ONLY thing deploy reads, so a config
 * that does not match its provider/runner is a bug that surfaces at trigger time
 * (or never, when the reader degrades it to null). The contract schema refines
 * the full service DTO, but create/update inputs are `.partial()` (zod forbids
 * `.omit()`/`.partial()` on a refined object), so the write path never ran the
 * refinement. Validate here, before anything is persisted.
 *
 * A `null` config is allowed: it means "not configured yet" and deploy fails
 * with an actionable message. A present config must match.
 */

export type ServiceConfigIssues = { field: string; issues: string[] }

function zodIssues(error: {
    issues: { path: PropertyKey[]; message: string }[]
}) {
    return error.issues.map((issue) => {
        const path = issue.path.map((segment) => String(segment)).join('.')
        return path.length > 0 ? `${path}: ${issue.message}` : issue.message
    })
}

export function providerConfigIssues(
    providerId: ServiceProviderType,
    config: unknown
): ServiceConfigIssues | null {
    if (config === null || config === undefined) return null
    const parsed = providerConfigSchemaById[providerId].safeParse(config)
    if (!parsed.success)
        return { field: 'providerConfig', issues: zodIssues(parsed.error) }
    return authSecretRefIssues(parsed.data)
}

/**
 * PROJ-023: which source-auth references this build can resolve.
 *
 * `providerservices#1.5`: `authSecretRef` accepted `vault`, `aws-secrets-manager`,
 * `gcp-secret-manager` and `azure-key-vault`, and no code read any of them — the
 * clone used the platform's own provider credential regardless. A reference that
 * cannot resolve is worse than no field: it looks like a credential boundary and
 * is not one. Until a provider store exists (`PROJ-035`), only the two values the
 * deploy path really implements are accepted; anything else is refused at write
 * time with the reason, instead of being stored and silently ignored.
 */
export const RESOLVABLE_AUTH_SECRET_REFS = ['default', 'none'] as const

export function authSecretRefIssues(config: {
    authSecretRef?: string
}): ServiceConfigIssues | null {
    const ref = config.authSecretRef
    if (ref === undefined || ref.length === 0) return null
    if ((RESOLVABLE_AUTH_SECRET_REFS as readonly string[]).includes(ref))
        return null
    return {
        field: 'providerConfig',
        issues: [
            `authSecretRef: '${ref}' is not a supported secret source; this build resolves ` +
                `'default' (the provider credential the platform stores) and 'none' (anonymous) only`,
        ],
    }
}

export function builderConfigIssues(
    builderId: ServiceRunnerType,
    config: unknown
): ServiceConfigIssues | null {
    if (config === null || config === undefined) return null
    const schema = Object.hasOwn(runnerConfigSchemaById, builderId)
        ? runnerConfigSchemaById[builderId]
        : undefined
    // A stored id the runner table does not know cannot be validated; say which
    // ids exist instead of throwing a TypeError on `undefined.safeParse`.
    if (!schema) {
        return {
            field: 'builderConfig',
            issues: [
                `'${builderId}' is not a registered service runner (one of ${SERVICE_RUNNER_TYPES.join(', ')})`,
            ],
        }
    }
    const parsed = schema.safeParse(config)
    return parsed.success
        ? null
        : { field: 'builderConfig', issues: zodIssues(parsed.error) }
}

/**
 * PROJ-041: a provider/runner id the deploy pipeline has no executor for must not be
 * stored. `worker-runtime`, `mock` and the `bitbucket` provider read back fine and then
 * deploy as an ordinary docker container or fail at trigger time; the shared executor
 * registry (`SERVICE_RUNNER_EXECUTIONS` / `SERVICE_PROVIDER_EXECUTIONS`) is the one place
 * that says so, and the refusal carries its reason. (`kubernetes` and `nomad` now have
 * real runners; both are executable.)
 */
export function providerExecutorIssues(
    providerId: ServiceProviderType
): ServiceConfigIssues | null {
    const reason = serviceProviderUnavailableReason(providerId)
    return reason ? { field: 'providerId', issues: [reason] } : null
}

export function builderExecutorIssues(
    builderId: ServiceRunnerType
): ServiceConfigIssues | null {
    const reason = serviceRunnerUnavailableReason(builderId)
    return reason ? { field: 'builderId', issues: [reason] } : null
}

/**
 * PROJ-048: the process list and the extra port mappings. Field-level shape
 * errors come from zod; uniqueness and the single-primary rule come from the
 * shared `serviceTopologyIssues`, so the contract refinement and this write path
 * agree.
 */
export function topologyIssues(input: {
    processes?: unknown
    portMappings?: unknown
}): ServiceConfigIssues[] {
    const issues: ServiceConfigIssues[] = []
    const processes = serviceProcessesSchema.safeParse(input.processes ?? [])
    const portMappings = servicePortMappingsSchema.safeParse(
        input.portMappings ?? []
    )
    if (!processes.success) {
        issues.push({ field: 'processes', issues: zodIssues(processes.error) })
    }
    if (!portMappings.success) {
        issues.push({
            field: 'portMappings',
            issues: zodIssues(portMappings.error),
        })
    }
    if (!processes.success || !portMappings.success) return issues

    for (const issue of serviceTopologyIssues({
        processes: processes.data,
        portMappings: portMappings.data,
    })) {
        issues.push({ field: issue.field, issues: [issue.message] })
    }
    return issues
}

/**
 * POD: the sidecar/config-file lists, bounded and cross-entry validated, and
 * only meaningful on the compose runner. A single-container runner would be
 * refused at deploy (`pod-guard`), so the write refuses that pairing now.
 */
export function podConfigIssues(input: {
    builderId: ServiceRunnerType
    sidecars?: unknown
    configFiles?: unknown
}): ServiceConfigIssues[] {
    const issues: ServiceConfigIssues[] = []
    const sidecars = serviceSidecarsInputSchema.safeParse(input.sidecars ?? [])
    const configFiles = serviceConfigFilesInputSchema.safeParse(
        input.configFiles ?? []
    )
    if (!sidecars.success)
        issues.push({ field: 'sidecars', issues: zodIssues(sidecars.error) })
    if (!configFiles.success)
        issues.push({
            field: 'configFiles',
            issues: zodIssues(configFiles.error),
        })

    const declared =
        (Array.isArray(input.sidecars) ? input.sidecars.length : 0) +
        (Array.isArray(input.configFiles) ? input.configFiles.length : 0)
    if (declared > 0 && input.builderId !== 'compose') {
        issues.push({
            field: 'builderId',
            issues: [
                `a pod (sidecars/config files) needs the 'compose' runner; '${input.builderId}' starts a single container`,
            ],
        })
    }
    return issues
}

/** Every issue on a service-shaped record, including the nested tree. */
export type ServiceConfigInput = {
    providerId: ServiceProviderType
    providerConfig?: unknown
    builderId: ServiceRunnerType
    builderConfig?: unknown
    processes?: unknown
    portMappings?: unknown
    sidecars?: unknown
    configFiles?: unknown
    /** FEAT-046: file overlays, bounded by count and total bytes. */
    patches?: unknown
    children?: readonly ServiceConfigInput[]
}

/** FEAT-046: re-validate the stored overlay list at the write seam. */
export function patchConfigIssues(
    patches: unknown
): ServiceConfigIssues | null {
    if (patches === null || patches === undefined) return null
    const parsed = servicePatchesInputSchema.safeParse(patches)
    return parsed.success
        ? null
        : { field: 'patches', issues: zodIssues(parsed.error) }
}

export function serviceConfigIssues(
    input: ServiceConfigInput
): ServiceConfigIssues[] {
    const issues: ServiceConfigIssues[] = []
    const providerExecutor = providerExecutorIssues(input.providerId)
    if (providerExecutor) issues.push(providerExecutor)
    const builderExecutor = builderExecutorIssues(input.builderId)
    if (builderExecutor) issues.push(builderExecutor)
    const provider = providerConfigIssues(
        input.providerId,
        input.providerConfig
    )
    if (provider) issues.push(provider)
    const builder = builderConfigIssues(input.builderId, input.builderConfig)
    if (builder) issues.push(builder)
    issues.push(
        ...topologyIssues({
            processes: input.processes,
            portMappings: input.portMappings,
        })
    )
    issues.push(
        ...podConfigIssues({
            builderId: input.builderId,
            sidecars: input.sidecars,
            configFiles: input.configFiles,
        })
    )
    const patches = patchConfigIssues(input.patches)
    if (patches) issues.push(patches)
    for (const child of input.children ?? []) {
        issues.push(...serviceConfigIssues(child))
    }
    return issues
}

/** Human-readable refusal reason: names the field and every issue. */
export function describeServiceConfigIssues(
    issues: readonly ServiceConfigIssues[]
): string {
    return issues
        .map(
            (entry) => `${entry.field} is invalid (${entry.issues.join('; ')})`
        )
        .join(' | ')
}
