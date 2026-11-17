import * as z from 'zod'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { serviceDependencyTargetConfigSchema } from './shared'

/**
 * PROJ-091 + PROJ-164: the dependency graph as deploy consumes it.
 *
 * `order` is dependency-first (a required target appears before its consumer)
 * and `waves` are the parallel groups; both contain only targets the cascade
 * DEPLOYS. `staging` targets are reused and `external` targets are link-only, so
 * they are reported apart instead of being ordered as if this run builds them.
 *
 * The per-edge `targetConfig` is what a preview/plan needs to decide reuse vs
 * create, and `link` holds reference expressions only (never values).
 */
const resolvedDependencyEdgeSchema = z.object({
    serviceId: z.uuid(),
    serviceName: z.string(),
    dependsOnServiceId: z.uuid(),
    dependsOnName: z.string(),
    isRequired: z.boolean(),
    /** PROJ-164 disposition of this edge's target. */
    disposition: z.enum(['deploy', 'reuse', 'link-only']),
    targetConfig: serviceDependencyTargetConfigSchema,
})

const serviceDependencyGraphOutputSchema = z.object({
    serviceId: z.uuid(),
    /** Dependency-first transitive order of the targets this cascade deploys. */
    order: z.array(z.uuid()),
    /** Parallel deploy waves; `waves.flat()` equals `order`. */
    waves: z.array(z.array(z.uuid())),
    /** Required transitive targets (must be ready before the consumer). */
    requiredServiceIds: z.array(z.uuid()),
    /** Optional transitive targets (deployed, failure does not block). */
    optionalServiceIds: z.array(z.uuid()),
    /** Required cascade targets that are currently inactive: deploy is gated. */
    inactiveRequiredServiceIds: z.array(z.uuid()),
    /** `staging` targets: reused as-is, not deployed by this cascade. */
    reusedServiceIds: z.array(z.uuid()),
    /** `external` targets: linked only, owned outside the platform. */
    externalServiceIds: z.array(z.uuid()),
    edges: z.array(resolvedDependencyEdgeSchema),
    /** Legacy/imported data can still contain a cycle; deploy must refuse it. */
    hasCycle: z.boolean(),
})

const serviceDependencyGraphOps = standard.zod(
    serviceDependencyGraphOutputSchema,
    'serviceDependencyGraph'
)

export const serviceDependencyGraphContract = serviceDependencyGraphOps
    .list()
    .summary(
        'Resolved dependency graph (order, waves, gating, PROJ-164 policy)'
    )
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/dependencies/graph`))
    .output(serviceDependencyGraphOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export { resolvedDependencyEdgeSchema, serviceDependencyGraphOutputSchema }
