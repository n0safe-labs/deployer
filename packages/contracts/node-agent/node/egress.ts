import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    WORKLOAD_EGRESS_CHAIN_PATTERN,
    WORKLOAD_EGRESS_MODES,
} from './egress-rules'

/**
 * Workload egress enforcement, on the node's own door.
 *
 * The agent is the only process with the host network namespace (`NET_ADMIN` and the host
 * `iptables`), so the runtime asks its local agent to install and verify a workload's chain.
 * The caller names a chain only: the arguments are rendered by the agent from the policy label
 * the runtime wrote on the workload, never supplied over RPC.
 */
export const workloadEgressEnforcementStateSchema = z.enum([
    'pending',
    'enforced',
    'failed',
    'unavailable',
])

/** How the chain is scoped: per resolved task IP, or by the boundary subnet. */
export const workloadEgressScopeSchema = z.enum(['tasks', 'boundary', 'none'])

export const workloadEgressModeSchema = z.enum(WORKLOAD_EGRESS_MODES)

export const workloadEgressChainSchema = z
    .string()
    .regex(WORKLOAD_EGRESS_CHAIN_PATTERN)

/**
 * The policy the runtime serialises into a Docker label.
 *
 * `apply`/`status` accept it as an optional argument so a runtime replica that lands on a node
 * with no task yet can still install the boundary jump immediately; the agent validates it
 * through the same pure parser and never trusts it as an argv.
 */
export const workloadEgressPolicySchema = z.object({
    version: z.literal(1),
    mode: workloadEgressModeSchema,
    chain: workloadEgressChainSchema,
    chainKey: z.string().min(1),
    serviceName: z.string().min(1),
    boundaryId: z.string().nullable(),
    networkName: z.string().nullable(),
    boundaryNetworkName: z.string().nullable(),
    platformNetworkName: z.string().nullable(),
    interfaceName: z.string().min(1),
    boundarySubnet: z.string().nullable(),
    platformSubnet: z.string().nullable(),
    /** Older labels default to the Swarm requirement; Docker writes `optional`. */
    platformIsolation: z.enum(['required', 'optional']).default('required'),
    staticDestinations: z.array(z.string()).readonly(),
    dnsResolvers: z.array(z.string()).readonly(),
})

export type WorkloadEgressPolicyPayload = z.infer<
    typeof workloadEgressPolicySchema
>

export const workloadEgressEnforcementSchema = z.object({
    /** The dedicated chain that was installed (or that could not be). */
    chain: workloadEgressChainSchema,
    /** The policy the workload declared. */
    mode: workloadEgressModeSchema,
    state: workloadEgressEnforcementStateSchema,
    scope: workloadEgressScopeSchema,
    serviceName: z.string().min(1),
    /** The agent's own node id (`standalone` when the engine is not a swarm member). */
    nodeId: z.string().min(1),
    /** One actionable line; always populated when the state is not `enforced`. */
    detail: z.string(),
    /** The IPs the jumps select, as installed; empty when the scope is `none`. */
    selectors: z.array(z.string()),
    boundarySubnet: z.string().nullable(),
    platformSubnet: z.string().nullable(),
    /** Wall clock, epoch milliseconds. */
    checkedAt: z.number().int(),
})

export type WorkloadEgressEnforcement = z.infer<
    typeof workloadEgressEnforcementSchema
>
export type WorkloadEgressEnforcementState =
    WorkloadEgressEnforcement['state']
export type WorkloadEgressScope = WorkloadEgressEnforcement['scope']

export const workloadEgressApplyInputSchema = z.object({
    chain: workloadEgressChainSchema,
    policy: workloadEgressPolicySchema.optional(),
})

export const workloadEgressStatusInputSchema = z.object({
    chain: workloadEgressChainSchema.optional(),
    policy: workloadEgressPolicySchema.optional(),
})

export const workloadEgressRemoveInputSchema = z.object({
    chain: workloadEgressChainSchema,
})

export const workloadEgressStatusListSchema = z.object({
    statuses: z.array(workloadEgressEnforcementSchema),
})

export const workloadEgressRemoveResultSchema = z.object({
    chain: workloadEgressChainSchema,
    removed: z.boolean(),
    detail: z.string(),
})

export type WorkloadEgressApplyInput = z.infer<
    typeof workloadEgressApplyInputSchema
>
export type WorkloadEgressStatusInput = z.infer<
    typeof workloadEgressStatusInputSchema
>
export type WorkloadEgressStatusList = z.infer<
    typeof workloadEgressStatusListSchema
>
export type WorkloadEgressRemoveResult = z.infer<
    typeof workloadEgressRemoveResultSchema
>

const applyOps = standard.zod(
    workloadEgressApplyInputSchema,
    'meshNodeEgressApply'
)

/** Nudge the agent to reconcile this chain now, then answer with the verified state. */
export const meshNodeEgressApplyContract = applyOps
    .create()
    .path('/egress/apply')
    .input((b) => b.body(workloadEgressApplyInputSchema))
    .output(workloadEgressEnforcementSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const statusOps = standard.zod(
    workloadEgressStatusInputSchema,
    'meshNodeEgressStatus'
)

/** Re-check the kernel: `enforced` is only reported after the rules were read back. */
export const meshNodeEgressStatusContract = statusOps
    .list()
    .path('/egress/status')
    .input(workloadEgressStatusInputSchema)
    .output(workloadEgressStatusListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const removeOps = standard.zod(
    workloadEgressRemoveInputSchema,
    'meshNodeEgressRemove'
)

/** Remove a workload's jumps and chain (a deployment that no longer declares the policy). */
export const meshNodeEgressRemoveContract = removeOps
    .create()
    .path('/egress/remove')
    .input((b) => b.body(workloadEgressRemoveInputSchema))
    .output(workloadEgressRemoveResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The `node.egress` router: served on the agent's local (service) socket only. */
export const meshNodeEgressContract = oc
    .meta(openapi({ tags: ['Mesh node egress'], prefix: '/node/egress' }))
    .router({
        apply: meshNodeEgressApplyContract,
        status: meshNodeEgressStatusContract,
        remove: meshNodeEgressRemoveContract,
    })
