import z from 'zod/v4'

/**
 * RFC 1123 DNS label — the exact shape the swarm name resolution accepts, so
 * a name that passes here is one the runtime can actually resolve. Anything
 * the resolver would reject is rejected at the contract boundary instead.
 */
export const runtimeServiceNameSchema = z
    .string()
    .regex(
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
        'Service names are lowercase DNS labels (letters, digits, "-"), at most 63 characters'
    )

/**
 * One resolvable service as discovery reports it.
 *
 * `deploymentId` is null while the service exists but nothing is deployed, so a
 * caller can tell "known service, no deployment" from "unknown service" instead
 * of guessing from a missing row.
 *
 * `replicas` is the desired count; zero is a scaled-down service, while a
 * negative count has no meaning to the orchestrator and is rejected.
 */
export const runtimeServiceSchema = z.object({
    name: runtimeServiceNameSchema,
    endpoint: z.string(),
    healthy: z.boolean(),
    replicas: z.number().int().nonnegative(),
    deploymentId: z.string().nullable(),
})
