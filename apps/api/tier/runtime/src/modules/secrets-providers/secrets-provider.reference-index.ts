import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { services } from '@deployer/nest-schema/global/project/deployment'
import { environmentVariables } from '@deployer/nest-schema/global/project/environment'
import {
    parseExternalSecretReference,
    secretsProviderKindLabel,
    type ExternalSecretReference,
    type SecretsProviderKind,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

/**
 * FEAT-143 — who references a provider.
 *
 * A reference is a value in a service's environment map or in an environment
 * variable row. Both stores are sealed, so there is no SQL `LIKE` that can find
 * a reference: the guard reads the maps, decrypts them through the column codec,
 * and parses each value with the same grammar the deployment resolver uses. A
 * value that merely starts with `vault://` but does not parse is a literal and
 * does not block a delete.
 */

export type SecretsProviderReference = {
    /** `service`: the saved service map; `environment-variable`: a variable row. */
    readonly source: 'service' | 'environment-variable'
    readonly id: string
    readonly name: string
    /** The variable name whose value is the reference. */
    readonly key: string
    readonly reference: ExternalSecretReference
}

export type SecretsProviderReferenceInput = {
    readonly source: 'service' | 'environment-variable'
    readonly id: string
    readonly name: string
    readonly values: Readonly<Record<string, string | null>>
}

/** Pure scanner: the same parser the resolver uses decides what is a dependency. */
export function providerReferencesInValues(
    input: SecretsProviderReferenceInput,
    provider: SecretsProviderKind
): SecretsProviderReference[] {
    const found: SecretsProviderReference[] = []
    for (const [key, value] of Object.entries(input.values)) {
        if (typeof value !== 'string') continue
        const reference = parseExternalSecretReference(value)
        if (reference?.provider !== provider) continue
        found.push({
            source: input.source,
            id: input.id,
            name: input.name,
            key,
            reference,
        })
    }
    return found
}

export type SecretsProviderReferenceIndexShape = {
    readonly references: (
        provider: SecretsProviderKind
    ) => Effect.Effect<
        readonly SecretsProviderReference[],
        DbError,
        DbRequirements
    >
}

export class SecretsProviderReferenceIndex extends Context.Service<
    SecretsProviderReferenceIndex,
    SecretsProviderReferenceIndexShape
>()('runtime/SecretsProviderReferenceIndex') {
    static readonly live = class SecretsProviderReferenceIndexImpl implements SecretsProviderReferenceIndexShape {
        references(
            provider: SecretsProviderKind
        ): ReturnType<SecretsProviderReferenceIndexShape['references']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const [serviceRows, variableRows] = yield* database.use(
                    async (db) =>
                        Promise.all([
                            db
                                .select({
                                    id: services.id,
                                    name: services.name,
                                    environmentVariables:
                                        services.environmentVariables,
                                })
                                .from(services),
                            db
                                .select({
                                    id: environmentVariables.id,
                                    serviceId: environmentVariables.serviceId,
                                    key: environmentVariables.key,
                                    value: environmentVariables.value,
                                    previewValue:
                                        environmentVariables.previewValue,
                                })
                                .from(environmentVariables),
                        ])
                )

                const names = new Map(
                    serviceRows.map((row) => [row.id, row.name] as const)
                )
                const found: SecretsProviderReference[] = []
                for (const service of serviceRows) {
                    found.push(
                        ...providerReferencesInValues(
                            {
                                source: 'service',
                                id: service.id,
                                name: service.name,
                                values: service.environmentVariables ?? {},
                            },
                            provider
                        )
                    )
                }
                for (const variable of variableRows) {
                    const owner =
                        variable.serviceId === null
                            ? 'all services'
                            : (names.get(variable.serviceId) ??
                              variable.serviceId)
                    found.push(
                        ...providerReferencesInValues(
                            {
                                source: 'environment-variable',
                                id: variable.id,
                                name: `${owner} (${variable.key})`,
                                values: {
                                    [variable.key]: variable.value,
                                    ...(variable.previewValue === null
                                        ? {}
                                        : {
                                              [`${variable.key} (preview)`]:
                                                  variable.previewValue,
                                          }),
                                },
                            },
                            provider
                        )
                    )
                }
                return found
            })
        }
    }
}

/** The refusal sentence; it names up to three dependants and never a value. */
export function referenceGuardMessage(
    provider: SecretsProviderKind,
    references: readonly SecretsProviderReference[]
): string {
    const who = references
        .slice(0, 3)
        .map((entry) =>
            entry.source === 'service'
                ? `service '${entry.name}' variable '${entry.key}'`
                : `variable '${entry.key}' on ${entry.name}`
        )
        .join(', ')
    const more =
        references.length > 3
            ? ` and ${String(references.length - 3)} more`
            : ''
    return `The ${secretsProviderKindLabel[provider]} provider is still referenced by ${who}${more}. Remove or repoint those references before deleting it.`
}
