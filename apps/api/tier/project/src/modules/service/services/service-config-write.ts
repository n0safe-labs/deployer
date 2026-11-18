import { ZodError } from 'zod/v4'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    providerConfigSchemaById,
    runnerConfigSchemaById,
    type Service,
} from '@deployer/contracts-entities'

/** The config fields of an update request and the stored row it is applied to. */
type ConfigWriteInput = {
    readonly providerId?: Service['providerId']
    readonly providerConfig?: Service['providerConfig']
    readonly builderId?: Service['builderId']
    readonly builderConfig?: Service['builderConfig']
}

type StoredServiceConfig = Pick<
    Service,
    'providerId' | 'providerConfig' | 'builderId' | 'builderConfig'
>

export type PlannedConfigWrite = {
    /** `undefined` leaves the column untouched; `null` clears it. */
    readonly providerConfig: Service['providerConfig'] | undefined
    readonly builderConfig: Service['builderConfig'] | undefined
    /** `field.path: message` strings; any other writer must refuse the save. */
    readonly errors: readonly string[]
}

/**
 * Merge a config write OVER the stored object instead of rebuilding it from
 * the schema keys the UI happens to render. A runner contract keeps its
 * `strategy`, `networkMode`, `gracefulShutdownSeconds`, `ports`, `args`,
 * `volumeMounts` and `secretRefs` when the form only edits one schema field.
 *
 * A changed provider/builder starts from the incoming object: the old shape
 * does not belong to the new id.
 */
function mergeConfig<T extends object>(stored: unknown, incoming: T): T {
    return isRecord(stored) ? Object.assign({}, stored, incoming) : incoming
}

/** A schema lookup that stays undefined for an id this build does not know. */
function schemaById<T>(catalog: Record<string, T>, id: string): T | undefined {
    return Object.hasOwn(catalog, id) ? catalog[id] : undefined
}

function issuesFor(field: string, parse: () => unknown): string[] {
    try {
        parse()
        return []
    } catch (error) {
        if (!(error instanceof ZodError)) throw error
        return error.issues.map((issue) => {
            const path =
                issue.path.length > 0
                    ? `${field}.${issue.path.map(String).join('.')}`
                    : field
            return `${path}: ${issue.message}`
        })
    }
}

/** Decide what to write and validate it against the id it claims to belong to. */
export function planServiceConfigWrite(
    input: ConfigWriteInput,
    stored: StoredServiceConfig
): PlannedConfigWrite {
    const providerChanged =
        input.providerId !== undefined && input.providerId !== stored.providerId
    const builderChanged =
        input.builderId !== undefined && input.builderId !== stored.builderId

    const providerConfig =
        input.providerConfig === undefined
            ? undefined
            : input.providerConfig === null
              ? null
              : providerChanged
                ? input.providerConfig
                : mergeConfig(stored.providerConfig, input.providerConfig)

    const builderConfig =
        input.builderConfig === undefined
            ? undefined
            : input.builderConfig === null
              ? null
              : builderChanged
                ? input.builderConfig
                : mergeConfig(stored.builderConfig, input.builderConfig)

    const errors: string[] = []

    const providerId = providerChanged ? input.providerId : stored.providerId
    const providerSchema = schemaById(providerConfigSchemaById, providerId)
    if (providerConfig && providerSchema) {
        errors.push(
            ...issuesFor('providerConfig', () =>
                providerSchema.parse(providerConfig)
            )
        )
    }

    const builderId = builderChanged ? input.builderId : stored.builderId
    const builderSchema = schemaById(runnerConfigSchemaById, builderId)
    if (builderConfig && builderSchema) {
        errors.push(
            ...issuesFor('builderConfig', () =>
                builderSchema.parse(builderConfig)
            )
        )
    }

    return { providerConfig, builderConfig, errors }
}
