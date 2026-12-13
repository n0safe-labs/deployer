import z from 'zod/v4'

/**
 * The protocol version this package speaks.
 *
 * A plain const, not an enum: the schema is built from it, so the literal the
 * compiler sees and the value the boundary accepts cannot drift apart.
 */
export const runtimeProtocolVersion = 1

export const runtimeProtocolVersionSchema = z.literal(runtimeProtocolVersion)

/**
 * The capabilities a runtime may advertise.
 *
 * Closed on purpose: clients enable screens and calls by matching a member, so
 * a free-form string would let a runtime claim a capability no client can
 * invoke. `info` carries an ARRAY of these rather than one flag per feature, so
 * a runtime can offer any subset while every client still shares one
 * vocabulary.
 */
export const runtimeFeatureSchema = z.enum([
    'identity',
    'discovery',
    'config',
    'flags',
    'logs',
    'metrics',
    'health',
    'processes',
    'jobs',
    'schedules',
    'events',
    'storage',
])

/**
 * Who this runtime is.
 *
 * Separate from `info` because identity is per-deployment while the protocol is
 * per-build: a client may cache `info` across deployments, but must re-read
 * `whoami` after one — and a redeploy must not look like a protocol change.
 */
export const runtimeWhoamiSchema = z.object({
    workloadId: z.string(),
    serviceId: z.string(),
    deploymentId: z.string(),
    projectId: z.string(),
    environment: z.string(),
    node: z.string(),
    scopes: z.array(z.string()),
    protocolVersion: runtimeProtocolVersionSchema,
})

/**
 * How to talk to this runtime.
 *
 * `min`/`max` sit next to the current version so a client can negotiate instead
 * of guessing: the current version is what this runtime prefers, the range is
 * what it still understands. With only one number, any version bump would break
 * every client that cannot upgrade in lockstep.
 */
export const runtimeInfoSchema = z.object({
    protocolVersion: runtimeProtocolVersionSchema,
    minProtocolVersion: runtimeProtocolVersionSchema,
    maxProtocolVersion: runtimeProtocolVersionSchema,
    features: z.array(runtimeFeatureSchema),
})
