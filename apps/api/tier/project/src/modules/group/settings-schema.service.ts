import type { SettingsSchemaView } from '@deployer/project-contracts'

import { SETTINGS_SCHEMA } from './settings-schema.data'

/** The settings schema the service serves. Static data, so this is a plain function and needs no provider. */
export function getSettingsSchema(): SettingsSchemaView {
    return SETTINGS_SCHEMA
}
