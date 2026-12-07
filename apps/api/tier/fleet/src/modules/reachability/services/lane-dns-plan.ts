/**
 * Lane DNS plan — which records make each lane's hostnames resolve.
 *
 * DNS is a separate plane from ingress: ingress decides how a packet reaches
 * Traefik, DNS decides where a NAME points. Keeping the two apart is what lets an
 * edge be provisioned without touching DNS, and lets a lane switch be a record
 * swap rather than a re-provision.
 *
 *   public    *.<domain>   whatever the EDGE PROVIDER asks for (`EdgeProvider.dnsRecords`):
 *                          a CNAME to a tunnel, A records to the nodes' public IPs, …
 *                          (only while the lane serves — a paused lane plans none)
 *   private   *.<domain>   A → every node's MESH address
 *   local     (none — every *.localhost name resolves to loopback, RFC 6761)
 *
 * A private domain under a reserved non-public suffix (`.internal`, `.localhost`,
 * …) is never planned: no public provider can serve it, and the operator resolves
 * it on the mesh instead.
 */

import {
    publicLaneServing,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'
import type { EdgeDnsRecord } from '@deployer/shared/core/modules/edge/edge-provider'

export type LaneDnsRecordPlan = {
    lane: 'public' | 'private'
} & EdgeDnsRecord

/** Suffixes no public DNS provider can serve. */
const NON_PUBLIC_SUFFIXES = [
    '.internal',
    '.localhost',
    '.local',
    '.home.arpa',
    '.lan',
]

export function isPubliclyResolvable(domain: string): boolean {
    const lower = `.${domain.toLowerCase()}`
    return !NON_PUBLIC_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

/**
 * Every record the lanes need: the public edge's own records plus the private
 * lane's, each tagged with its lane.
 *
 * One name gets ONE plan: when both lanes ask for the same wildcard, the public
 * edge owns it. Two plans for one name converge against each other — the first
 * deletes what the second created — so every sweep would rewrite the record set.
 */
export function planLaneDnsRecords(
    lanes: IngressLanes,
    inputs: {
        publicEdgeRecords: readonly EdgeDnsRecord[]
        meshAddresses: readonly string[]
    }
): LaneDnsRecordPlan[] {
    const plans: LaneDnsRecordPlan[] =
        // A paused lane keeps its provider but serves nothing: its names are withdrawn
        // (a record pointing at a tunnel with no route is a false green everywhere).
        (publicLaneServing(lanes) ? inputs.publicEdgeRecords : []).map(
            (record) => ({ ...record, lane: 'public' })
        )
    const publicNames = new Set(plans.map((plan) => plan.name.toLowerCase()))
    const privateName = `*.${lanes.private.domain}`
    if (
        lanes.private.enabled &&
        isPubliclyResolvable(lanes.private.domain) &&
        inputs.meshAddresses.length > 0 &&
        !publicNames.has(privateName.toLowerCase())
    ) {
        plans.push({
            lane: 'private',
            name: privateName,
            type: 'A',
            contents: [...new Set(inputs.meshAddresses)].sort(),
            proxied: false,
            preferredAccountId: null,
        })
    }
    return plans
}
