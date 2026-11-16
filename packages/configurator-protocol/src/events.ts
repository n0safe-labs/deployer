import z from 'zod/v4'

const configuration = z.record(z.string(), z.json())
const revision = z.number().int().nonnegative()

/**
 * eventId and sequence exist for reconnect: the ui resumes from the last
 * eventId it applied, and drops any event whose sequence it has already seen,
 * so the cli can replay a buffer without tracking per-connection state.
 */
const envelope = {
    eventId: z.string(),
    sequence: z.number().int().nonnegative(),
}

const implementationRef = z.object({
    operationId: z.string(),
    step: z.string(),
})

export const sessionSnapshotSchema = z.object({
    ...envelope,
    type: z.literal('session.snapshot'),
    revision,
    configuration,
    implementation: implementationRef.optional(),
})

export const configurationValidationSchema = z.object({
    ...envelope,
    type: z.literal('configuration.validation'),
    revision,
    issues: z.array(
        z.object({ path: z.array(z.string()), message: z.string() })
    ),
})

export const implementationStartedSchema = z.object({
    ...envelope,
    type: z.literal('implementation.started'),
    operationId: z.string(),
    revision,
    step: z.string(),
})

export const implementationProgressSchema = z.object({
    ...envelope,
    type: z.literal('implementation.progress'),
    operationId: z.string(),
    revision,
    progress: z.number().min(0).max(1),
    message: z.string(),
})

export const implementationLogSchema = z.object({
    ...envelope,
    type: z.literal('implementation.log'),
    operationId: z.string(),
    revision,
    level: z.enum(['debug', 'info', 'warn', 'error']),
    message: z.string(),
})

export const implementationCompletedSchema = z.object({
    ...envelope,
    type: z.literal('implementation.completed'),
    operationId: z.string(),
    revision,
    success: z.boolean(),
    result: z.json().optional(),
})

export const implementationFailedSchema = z.object({
    ...envelope,
    type: z.literal('implementation.failed'),
    operationId: z.string(),
    revision,
    error: z.object({ code: z.string(), message: z.string() }),
})

export const sessionStateSchema = z.object({
    ...envelope,
    type: z.literal('session.state'),
    phase: z.enum([
        'idle',
        'editing',
        'validating',
        'implementing',
        'completed',
        'failed',
    ]),
})

export const configuratorEventSchema = z.discriminatedUnion('type', [
    sessionSnapshotSchema,
    configurationValidationSchema,
    implementationStartedSchema,
    implementationProgressSchema,
    implementationLogSchema,
    implementationCompletedSchema,
    implementationFailedSchema,
    sessionStateSchema,
])

export type ConfiguratorEvent = z.infer<typeof configuratorEventSchema>
export type SessionPhase = z.infer<typeof sessionStateSchema>['phase']
