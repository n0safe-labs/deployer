'use client'

import { orpc } from '@/lib/orpc'

/**
 * The network domain's oRPC endpoints, flat-aliased: the root lane/DNS/tunnel
 * procedures plus every operation the nested hooks read or write
 * (`domains/`, `provider/`, `tunnels/` and `zones/` wrap the root hooks,
 * except `zones/use-zones.ts`, whose paged all-records read calls
 * `dnsRecords` directly).
 */
export const networkEndpoints = {
    overview: orpc.network.overview,
    tunnels: orpc.network.tunnels,
    tunnelDetail: orpc.network.tunnelDetail,
    dnsProviders: orpc.network.dnsProviders,
    inspectDomain: orpc.network.inspectDomain,
    dnsZones: orpc.network.dnsZones,
    dnsRecords: orpc.network.dnsRecords,
    dnsRecordCheck: orpc.network.dnsRecordCheck,
    publicIp: orpc.network.publicIp,
    setPrivateLane: orpc.network.setPrivateLane,
    setConsoleVisibility: orpc.network.setConsoleVisibility,
    prepareDomain: orpc.network.prepareDomain,
    servePublicLane: orpc.network.servePublicLane,
    pausePublicLane: orpc.network.pausePublicLane,
    resumePublicLane: orpc.network.resumePublicLane,
    teardownPublicLane: orpc.network.teardownPublicLane,
    checkLane: orpc.network.checkLane,
    checkHostname: orpc.network.checkHostname,
    createDnsProvider: orpc.network.createDnsProvider,
    updateDnsProvider: orpc.network.updateDnsProvider,
    removeDnsProvider: orpc.network.removeDnsProvider,
    verifyDnsProvider: orpc.network.verifyDnsProvider,
    replaceDnsToken: orpc.network.replaceDnsToken,
    createDnsRecord: orpc.network.createDnsRecord,
    updateDnsRecord: orpc.network.updateDnsRecord,
    removeDnsRecord: orpc.network.removeDnsRecord,
    createTunnel: orpc.network.createTunnel,
    removeTunnel: orpc.network.removeTunnel,
} as const

export type NetworkEndpoints = typeof networkEndpoints
