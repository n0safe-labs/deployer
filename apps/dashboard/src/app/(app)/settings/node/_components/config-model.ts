import type {
    SettingNodeConfig,
    SettingNodeConfigInput,
} from '@deployer/bff-contracts'

import { splitList } from '@/domains/settings/format'

/** The form's values: every field a string or list, so the inputs stay controlled. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
export type ConfigFormValues = {
    strategy: 'local' | 'remote'
    meshUrls: string
    databaseUrl: string
    region: string
    zone: string
    version: string
    roles: string[]
    routingMode: string
    consistencyMode: string
}

/** The value of a select that means "not set". Radix reserves the empty string. */
export const UNSET = 'unset'

export const ROLES = ['edge', 'relay', 'partition-owner', 'observer'] as const
export const ROUTING_MODES = [
    'latency',
    'balanced',
    'throughput',
    'resilience',
] as const
export const CONSISTENCY_MODES = ['ap', 'cp', 'hybrid'] as const

export function seedConfigForm(config: SettingNodeConfig): ConfigFormValues {
    return {
        strategy: config.strategy,
        meshUrls: config.meshUrls.join('\n'),
        // The stored URL is never sent to the browser; blank means "keep it".
        databaseUrl: '',
        region: config.region ?? '',
        zone: config.zone ?? '',
        version: config.version ?? '',
        roles: [...config.roles],
        routingMode: config.routingMode ?? UNSET,
        consistencyMode: config.consistencyMode ?? UNSET,
    }
}

function textOrNull(value: string): string | null {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function pick<T extends string>(
    value: string,
    allowed: readonly T[]
): T | null {
    return allowed.find((candidate) => candidate === value) ?? null
}

/**
 * The procedure's input from the form. The database URL is left out when blank, which keeps
 * the stored one: the form never shows it, so it can never silently overwrite it with nothing.
 */
export function toConfigInput(
    values: ConfigFormValues
): SettingNodeConfigInput {
    const roles = ROLES.filter((role) => values.roles.includes(role))
    const databaseUrl = values.databaseUrl.trim()
    return {
        strategy: values.strategy,
        meshUrls: splitList(values.meshUrls),
        ...(databaseUrl === '' ? {} : { databaseUrl }),
        region: textOrNull(values.region),
        zone: textOrNull(values.zone),
        version: textOrNull(values.version),
        roles: roles.length === 0 ? null : roles,
        routingMode: pick(values.routingMode, ROUTING_MODES),
        consistencyMode: pick(values.consistencyMode, CONSISTENCY_MODES),
    }
}
