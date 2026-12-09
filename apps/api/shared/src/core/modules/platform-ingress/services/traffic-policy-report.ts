/**
 * traffic-policy-report.ts — the pure row mapper for
 * `traffic_policy_reports`.
 *
 * Deliberately no repository and no DB import: the fleet publish path already
 * holds a plan, and this turns it into the exact insert shape the table
 * expects. The table records what was enforced (and why not); it is a report,
 * never an input Traefik reads.
 */

import {
    assertTrafficPolicyClaimable,
    type RuntimeKind,
    type TrafficPolicyState,
    type TrafficStance,
    type WorkloadTrafficPolicyPlan,
} from './workload-traffic-policy'

export type TrafficPolicyReportScope =
    | {
          readonly envKind: string
          readonly scopeKind: 'group'
          readonly groupId: string
          readonly serviceId?: null
      }
    | {
          readonly envKind: string
          readonly scopeKind: 'service'
          readonly serviceId: string
          /** The parent group, when the caller knows it. */
          readonly groupId?: string | null
      }

export type TrafficPolicyWorkloadIdentity =
    'none' | 'edge-mtls' | 'workload-mtls' | 'unsupported'

export type TrafficPolicyReportView = {
    readonly envKind: string
    readonly scopeKind: 'group' | 'service'
    readonly groupId: string | null
    readonly serviceId: string | null
    readonly runtimeKind: RuntimeKind
    readonly stance: TrafficStance
    readonly mutualTls: boolean
    /** The ingress stance is in force: deny-all default deny, or the allow-inside routing default. */
    readonly ingressEnforced: boolean
    readonly workloadIdentity: TrafficPolicyWorkloadIdentity
    readonly enforcementState: TrafficPolicyState
    readonly reason: string | null
}

/**
 * The strongest identity the plan actually enforces. `edge-mtls` means only
 * the client→Traefik leg is authenticated and the workload leg is not; it is
 * a partial result, never a mutual-TLS success. `workload-mtls` is the
 * strongest workload leg and may still miss the edge leg; the plan's state and
 * reason carry that distinction.
 */
export function workloadIdentityOf(
    plan: WorkloadTrafficPolicyPlan
): TrafficPolicyWorkloadIdentity {
    if (!plan.mutualTls) return 'none'
    if (plan.concerns.workloadMtls.enforced) return 'workload-mtls'
    if (plan.concerns.edgeMtls.enforced) return 'edge-mtls'
    return 'unsupported'
}

/**
 * Map a plan to the `traffic_policy_reports` insert shape. `reason` is the
 * same fail-closed refusal the publish path must surface; it is null exactly
 * when the requested policy is fully claimable.
 */
export function toTrafficPolicyReportView(
    plan: WorkloadTrafficPolicyPlan,
    scope: TrafficPolicyReportScope
): TrafficPolicyReportView {
    const envKind = scope.envKind.trim()
    if (envKind === '') {
        throw new Error('A traffic policy report needs a non-empty env kind.')
    }
    if (scope.scopeKind === 'group' && scope.groupId.trim() === '') {
        throw new Error(
            'A group-scoped traffic policy report needs a group id.'
        )
    }
    if (scope.scopeKind === 'service' && scope.serviceId.trim() === '') {
        throw new Error(
            'A service-scoped traffic policy report needs a service id.'
        )
    }

    return {
        envKind,
        scopeKind: scope.scopeKind,
        groupId:
            scope.groupId === undefined || scope.groupId === null
                ? null
                : scope.groupId,
        serviceId:
            scope.scopeKind === 'service'
                ? scope.serviceId
                : (scope.serviceId ?? null),
        runtimeKind: plan.runtimeKind,
        stance: plan.stance,
        mutualTls: plan.mutualTls,
        ingressEnforced: plan.concerns.stance.enforced,
        workloadIdentity: workloadIdentityOf(plan),
        enforcementState: plan.state,
        reason: assertTrafficPolicyClaimable(plan),
    }
}
