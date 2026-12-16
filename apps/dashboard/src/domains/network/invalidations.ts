'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { networkEndpoints, type NetworkEndpoints } from './endpoints'

/**
 * Every network read. The old scope was the whole `network` namespace
 * (`orpc.network.key()`): a lane change moves the exposure, the DNS rows and
 * the teardown preview with it. `['network', 'dnsRecordsAll']` is the custom
 * paged-all-records query in `zones/use-zones.ts`, which that scope also
 * prefix-matched.
 *
 * `checkLane` / `checkHostname` deliberately have NO entry: they are probes
 * whose result is shown in place and never invalidated anything.
 */
const networkQueryKeys = (keys: NetworkEndpoints): QueryKey[] => [
    keys.overview.key(),
    keys.tunnels.key(),
    keys.tunnelDetail.key(),
    keys.dnsProviders.key(),
    keys.inspectDomain.key(),
    keys.dnsZones.key(),
    keys.dnsRecords.key(),
    keys.dnsRecordCheck.key(),
    keys.publicIp.key(),
    ['network', 'dnsRecordsAll'],
]

export const networkInvalidations = defineInvalidations(networkEndpoints, {
    setPrivateLane: ({ keys }) => networkQueryKeys(keys),
    setConsoleVisibility: ({ keys }) => networkQueryKeys(keys),
    prepareDomain: ({ keys }) => networkQueryKeys(keys),
    servePublicLane: ({ keys }) => networkQueryKeys(keys),
    pausePublicLane: ({ keys }) => networkQueryKeys(keys),
    resumePublicLane: ({ keys }) => networkQueryKeys(keys),
    teardownPublicLane: ({ keys }) => networkQueryKeys(keys),
    createDnsProvider: ({ keys }) => networkQueryKeys(keys),
    updateDnsProvider: ({ keys }) => networkQueryKeys(keys),
    removeDnsProvider: ({ keys }) => networkQueryKeys(keys),
    verifyDnsProvider: ({ keys }) => networkQueryKeys(keys),
    replaceDnsToken: ({ keys }) => networkQueryKeys(keys),
    createDnsRecord: ({ keys }) => networkQueryKeys(keys),
    updateDnsRecord: ({ keys }) => networkQueryKeys(keys),
    removeDnsRecord: ({ keys }) => networkQueryKeys(keys),
    createTunnel: ({ keys }) => networkQueryKeys(keys),
    removeTunnel: ({ keys }) => networkQueryKeys(keys),
})
