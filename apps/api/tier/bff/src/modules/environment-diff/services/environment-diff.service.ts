import { Context, Effect } from 'effect'

import type { EnvironmentDiffUnavailable } from '@deployer/bff-contracts/modules/environments-diff'
import { projectContract } from '@deployer/project-contracts'

import { ServiceClients } from '@/clients/service-clients'

import {
    diffEnvironments,
    type DiffEnvironmentConfig,
    type DiffEnvironmentSummary,
    type DiffServiceLink,
    type DiffVariableEntry,
} from './environment-diff.model'

/**
 * Environment divergence diff at the edge (E03-B).
 *
 * Composes the project service's reads — both full environments (their
 * config records feed the `config` group; runtime `metadata` is dropped),
 * both variable lists, the project's service links, and the environment
 * list — and hands them to the pure diff. The two environment reads are
 * primary: when one fails the procedure fails, because neither a summary
 * nor a config record can be fabricated. Every other section that fails
 * lands in `unavailable` with the real reason and its groups are omitted —
 * the answer never claims equality it did not read. Secret values never
 * cross this seam: the list already carries `value: null` for secrets (it
 * exposes no hash), and the diff compares their presence and named
 * reference only.
 */

function errorReason(error: unknown): string {
    if (error instanceof Error && error.message !== '') return error.message
    const candidate = error as {
        publicMessage?: unknown
        message?: unknown
        reason?: unknown
    } | null
    if (candidate !== null && typeof candidate === 'object') {
        if (typeof candidate.publicMessage === 'function') {
            const message: unknown = (
                candidate.publicMessage as () => unknown
            ).call(candidate)
            if (typeof message === 'string' && message !== '') return message
        }
        if (typeof candidate.message === 'string' && candidate.message !== '')
            return candidate.message
        if (typeof candidate.reason === 'string' && candidate.reason !== '')
            return candidate.reason
    }
    return 'the project service did not answer this read'
}

function summaryOf(env: {
    id: string
    name: string
    kind: DiffEnvironmentSummary['kind']
    status: string
    isActive: boolean
    description?: string | null
}): DiffEnvironmentSummary {
    return {
        id: env.id,
        name: env.name,
        kind: env.kind,
        status: env.status,
        paused: !env.isActive,
        description: env.description ?? null,
    }
}

/**
 * The full-config record of a `getEnvironment` result, minus runtime
 * `metadata`: exactly the fields the pure diff's `config` group compares.
 */
function configOf(env: {
    rules: unknown
    trigger: unknown
    domainConfig: unknown
    deploymentConfig: unknown
    requireApproval: boolean
}): DiffEnvironmentConfig {
    return {
        rules: env.rules,
        trigger: env.trigger,
        domainConfig: env.domainConfig,
        deploymentConfig: env.deploymentConfig,
        requireApproval: env.requireApproval,
    }
}

class EnvironmentDiffServiceImpl {
    diff(projectId: string, leftId: string, rightId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor('project', projectContract)

            // Primary reads: a missing summary cannot be fabricated, so a
            // failure here fails the procedure with the owner's refusal.
            const leftEnv = yield* project.getEnvironment({
                params: { id: projectId, environmentId: leftId },
            })
            const rightEnv = yield* project.getEnvironment({
                params: { id: projectId, environmentId: rightId },
            })

            const unavailable: EnvironmentDiffUnavailable[] = []

            const environments = yield* Effect.result(
                project.listEnvironments({
                    params: { id: projectId },
                    query: {},
                })
            )
            if (environments._tag === 'Failure') {
                unavailable.push({
                    section: 'environments',
                    reason: errorReason(environments.failure),
                })
            }

            const leftVars = yield* Effect.result(
                project.listEnvironmentVariables({
                    params: { id: projectId, environmentId: leftId },
                })
            )
            if (leftVars._tag === 'Failure') {
                unavailable.push({
                    section: 'variables',
                    reason: `left environment: ${errorReason(leftVars.failure)}`,
                })
            }
            const rightVars = yield* Effect.result(
                project.listEnvironmentVariables({
                    params: { id: projectId, environmentId: rightId },
                })
            )
            if (rightVars._tag === 'Failure') {
                unavailable.push({
                    section: 'variables',
                    reason: `right environment: ${errorReason(rightVars.failure)}`,
                })
            }

            const links = yield* Effect.result(
                project.listServiceEnvironmentLinks({
                    params: { id: projectId },
                })
            )
            let linkRows: DiffServiceLink[] | null = null
            if (links._tag === 'Failure') {
                const reason = errorReason(links.failure)
                unavailable.push({ section: 'services', reason })
                unavailable.push({ section: 'links', reason })
            } else {
                linkRows = links.success.links.map((link) => ({
                    serviceId: link.serviceId,
                    environmentId: link.environmentId,
                    serviceName: link.serviceName,
                    isEnabled: link.isEnabled,
                    overrides: link.overrides,
                }))
            }

            const toEntry = (entry: {
                key: string
                serviceId: string | null
                isSecret: boolean
                value: string | null
                ref: string
                masked: string
                hasValue: boolean
                isDynamic: boolean
                template: string | null
            }): DiffVariableEntry => ({
                key: entry.key,
                serviceId: entry.serviceId,
                isSecret: entry.isSecret,
                value: entry.isSecret ? null : entry.value,
                ref: entry.ref,
                masked: entry.masked,
                hasValue: entry.hasValue,
                isDynamic: entry.isDynamic,
                template: entry.template,
            })

            return diffEnvironments({
                left: summaryOf(leftEnv),
                right: summaryOf(rightEnv),
                leftConfig: configOf(leftEnv),
                rightConfig: configOf(rightEnv),
                leftVariables:
                    leftVars._tag === 'Success'
                        ? leftVars.success.variables.map(toEntry)
                        : null,
                rightVariables:
                    rightVars._tag === 'Success'
                        ? rightVars.success.variables.map(toEntry)
                        : null,
                links: linkRows,
                unavailable,
                generatedAt: new Date().toISOString(),
            })
        })
    }
}

export type EnvironmentDiffServiceShape = EnvironmentDiffServiceImpl

export class EnvironmentDiffService extends Context.Service<
    EnvironmentDiffService,
    EnvironmentDiffServiceShape
>()('bff/EnvironmentDiffService') {
    static readonly live = EnvironmentDiffServiceImpl
}
