import { Context, Effect } from 'effect'

import {
    buildersCatalog,
    builderConfigValidators,
    builderSchemasCatalog,
    providersCatalog,
    providerConfigValidators,
    providerSchemasCatalog,
} from '@deployer/provider-schema'

import { FleetNotFound } from '../../../core/fleet.errors'

/** The outcome of validating a config against a provider's or builder's schema. */
export type ConfigValidation = {
    readonly valid: boolean
    readonly errors: string[]
}

/** A zod-like validator, as the catalogs expose it. */
type Validator = {
    safeParse(config: unknown): {
        success: boolean
        error?: { issues: { path: PropertyKey[]; message: string }[] }
    }
}

const validate = (
    validator: Validator,
    config: Record<string, unknown>
): ConfigValidation => {
    const parsed = validator.safeParse(config)
    if (parsed.success) return { valid: true, errors: [] }
    return {
        valid: false,
        errors: (parsed.error?.issues ?? []).map((issue) => {
            const path =
                issue.path.length > 0
                    ? `${issue.path.map(String).join('.')}: `
                    : ''
            return `${path}${issue.message}`
        }),
    }
}

const notFound = (what: string, id: string) =>
    new FleetNotFound({ reason: `${what} '${id}' not found` })

/**
 * Read-only access to the provider and builder catalogs. Nothing here touches I/O, so no method
 * needs a requirement: an unknown id is a typed `FleetNotFound`, not a throw.
 */
export type ProviderSchemaServiceShape = {
    readonly getAllProviders: () => Effect.Effect<typeof providersCatalog>
    readonly getProviderSchema: (
        id: string
    ) => Effect.Effect<(typeof providerSchemasCatalog)[string], FleetNotFound>
    readonly getCompatibleBuilders: (
        providerId: string
    ) => Effect.Effect<typeof buildersCatalog, FleetNotFound>
    readonly getAllBuilders: () => Effect.Effect<typeof buildersCatalog>
    readonly getBuilderSchema: (
        id: string
    ) => Effect.Effect<(typeof builderSchemasCatalog)[string], FleetNotFound>
    readonly getCompatibleProviders: (
        builderId: string
    ) => Effect.Effect<typeof providersCatalog, FleetNotFound>
    readonly validateProviderConfig: (
        providerId: string,
        config: Record<string, unknown>
    ) => Effect.Effect<ConfigValidation, FleetNotFound>
    readonly validateBuilderConfig: (
        builderId: string,
        config: Record<string, unknown>
    ) => Effect.Effect<ConfigValidation, FleetNotFound>
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class ProviderSchemaService extends Context.Service<
    ProviderSchemaService,
    ProviderSchemaServiceShape
>()('fleet/ProviderSchemaService') {
    /** The service over the shipped catalogs; no collaborators, so nothing is wired. */
    static readonly live = class ProviderSchemaServiceImpl implements ProviderSchemaServiceShape {
        getAllProviders(): ReturnType<
            ProviderSchemaServiceShape['getAllProviders']
        > {
            return Effect.succeed(providersCatalog)
        }

        getProviderSchema(
            id: string
        ): ReturnType<ProviderSchemaServiceShape['getProviderSchema']> {
            return Effect.gen(function* () {
                const schema = providerSchemasCatalog[id]
                if (!schema) return yield* notFound('Provider schema', id)
                return schema
            })
        }

        getCompatibleBuilders(
            providerId: string
        ): ReturnType<ProviderSchemaServiceShape['getCompatibleBuilders']> {
            return Effect.gen(function* () {
                const provider = providersCatalog.find(
                    (item) => item.id === providerId
                )
                if (!provider) return yield* notFound('Provider', providerId)
                return buildersCatalog.filter((builder) =>
                    provider.supportedBuilders.includes(builder.id)
                )
            })
        }

        getAllBuilders(): ReturnType<
            ProviderSchemaServiceShape['getAllBuilders']
        > {
            return Effect.succeed(buildersCatalog)
        }

        getBuilderSchema(
            id: string
        ): ReturnType<ProviderSchemaServiceShape['getBuilderSchema']> {
            return Effect.gen(function* () {
                const schema = builderSchemasCatalog[id]
                if (!schema) return yield* notFound('Builder schema', id)
                return schema
            })
        }

        getCompatibleProviders(
            builderId: string
        ): ReturnType<ProviderSchemaServiceShape['getCompatibleProviders']> {
            return Effect.gen(function* () {
                const builder = buildersCatalog.find(
                    (item) => item.id === builderId
                )
                if (!builder) return yield* notFound('Builder', builderId)
                return providersCatalog.filter((provider) =>
                    builder.compatibleProviders.includes(provider.id)
                )
            })
        }

        validateProviderConfig(
            providerId: string,
            config: Record<string, unknown>
        ): ReturnType<ProviderSchemaServiceShape['validateProviderConfig']> {
            return Effect.gen(function* () {
                const validator = providerConfigValidators[providerId]
                if (!validator) return yield* notFound('Provider', providerId)
                return validate(validator, config)
            })
        }

        validateBuilderConfig(
            builderId: string,
            config: Record<string, unknown>
        ): ReturnType<ProviderSchemaServiceShape['validateBuilderConfig']> {
            return Effect.gen(function* () {
                const validator = builderConfigValidators[builderId]
                if (!validator) return yield* notFound('Builder', builderId)
                return validate(validator, config)
            })
        }
    }
}
