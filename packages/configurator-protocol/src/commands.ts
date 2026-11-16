import z from 'zod/v4'

// the wizard owns the configuration's shape; the protocol only transports it
const configuration = z.record(z.string(), z.json())

const revision = z.number().int().nonnegative()

export const configurationUpdateSchema = z.object({
    type: z.literal('configuration.update'),
    revision,
    patch: configuration,
})

export const configurationValidateSchema = z.object({
    type: z.literal('configuration.validate'),
    revision,
})

export const implementationStartSchema = z.object({
    type: z.literal('implementation.start'),
    revision,
})

export const implementationCancelSchema = z.object({
    type: z.literal('implementation.cancel'),
    operationId: z.string(),
})

export const sessionPingSchema = z.object({ type: z.literal('session.ping') })

export const configuratorCommandSchema = z.discriminatedUnion('type', [
    configurationUpdateSchema,
    configurationValidateSchema,
    implementationStartSchema,
    implementationCancelSchema,
    sessionPingSchema,
])

export type ConfiguratorCommand = z.infer<typeof configuratorCommandSchema>
export type ConfigurationUpdate = z.infer<typeof configurationUpdateSchema>
