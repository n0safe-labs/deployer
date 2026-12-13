import type {
    SettingNodeConfig,
    SettingNodeConfigInput,
} from '@deployer/bff-contracts'

import { splitList } from '@/domains/settings/format'

/**
 * The form's values: every field a string or list, so the inputs stay controlled.
 *
 * ── WHAT IS EDITABLE, AND WHAT IS NOT ──────────────────────────────────────
 * The node's config file owns the strategy, the mesh addresses and the database URL.
 * Region, zone, version, roles and routing/consistency modes are REPORTED BY THE
 * RUNNING NODE: the shared mesh controller derives them from the process and
 * discards input. They are not form values and not part of the save payload; the
 * panel renders them read-only with "not reported by the node" for a null.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
export type ConfigFormValues = {
    strategy: 'local' | 'remote'
    meshUrls: string
    databaseUrl: string
}

export function seedConfigForm(config: SettingNodeConfig): ConfigFormValues {
    return {
        strategy: config.strategy,
        meshUrls: config.meshUrls.join('\n'),
        // The stored URL is never sent to the browser; blank means "keep it".
        databaseUrl: '',
    }
}

/**
 * The procedure's input from the form. The database URL is left out when blank, which keeps
 * the stored one: the form never shows it, so it can never silently overwrite it with nothing.
 */
export function toConfigInput(
    values: ConfigFormValues
): SettingNodeConfigInput {
    const databaseUrl = values.databaseUrl.trim()
    return {
        strategy: values.strategy,
        meshUrls: splitList(values.meshUrls),
        ...(databaseUrl === '' ? {} : { databaseUrl }),
    }
}
