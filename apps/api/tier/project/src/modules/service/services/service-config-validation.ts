import type {
    ServiceProviderType,
    ServiceRunnerType,
} from '@deployer/contracts-common'
import {
    providerConfigSchemaById,
    runnerConfigSchemaById,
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
    return parsed.success
        ? null
        : { field: 'providerConfig', issues: zodIssues(parsed.error) }
}

export function builderConfigIssues(
    builderId: ServiceRunnerType,
    config: unknown
): ServiceConfigIssues | null {
    if (config === null || config === undefined) return null
    const parsed = runnerConfigSchemaById[builderId].safeParse(config)
    return parsed.success
        ? null
        : { field: 'builderConfig', issues: zodIssues(parsed.error) }
}

/** Every issue on a service-shaped record, including the nested tree. */
export type ServiceConfigInput = {
    providerId: ServiceProviderType
    providerConfig?: unknown
    builderId: ServiceRunnerType
    builderConfig?: unknown
    children?: readonly ServiceConfigInput[]
}

export function serviceConfigIssues(
    input: ServiceConfigInput
): ServiceConfigIssues[] {
    const issues: ServiceConfigIssues[] = []
    const provider = providerConfigIssues(
        input.providerId,
        input.providerConfig
    )
    if (provider) issues.push(provider)
    const builder = builderConfigIssues(input.builderId, input.builderConfig)
    if (builder) issues.push(builder)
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
            (entry) =>
                `${entry.field} does not match the configured provider/runner (${entry.issues.join('; ')})`
        )
        .join(' | ')
}
