import z from 'zod/v4'

import { jsonSchema } from '@deployer/capabilities'

/** The stored settings document's version. Readers migrate in memory; writers write this one. */
export const SERVICE_SETTINGS_VERSION = 1 as const

/**
 * One service's own values, plus what the running build did not understand.
 *
 * `values` is sparse: only keys this service actually sets. `extra` preserves keys written by a
 * newer dashboard so an older one cannot delete them; it is read-only and never reaches a plan
 * (`24-extensibility-program.md` §24.7.3, M5).
 */
export const serviceSettingsV1Schema = z.object({
    version: z
        .literal(SERVICE_SETTINGS_VERSION)
        .default(SERVICE_SETTINGS_VERSION),
    values: z.record(z.string(), jsonSchema).default({}),
    extra: z.record(z.string(), jsonSchema).default({}),
})

export type ServiceSettingsV1 = z.output<typeof serviceSettingsV1Schema>

/** One environment's overlay over the service values; only `scope: 'environment'` keys apply. */
export const serviceSettingsOverlaySchema = z.object({
    settings: z
        .object({
            values: z.record(z.string(), jsonSchema).default({}),
        })
        .optional(),
})

export type ServiceSettingsOverlay = z.output<
    typeof serviceSettingsOverlaySchema
>
