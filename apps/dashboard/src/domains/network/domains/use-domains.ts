'use client'

import { useCallback, useMemo } from 'react'

import { pathOfGroup, rootGroup } from '@/domains/tree/core/path'
import { setSetting } from '@/domains/tree/core/state'
import { useTree } from '@/domains/tree/core/store'

import { useNetworkDnsZones, useNetworkOverview } from '../hooks'
import { groupDomainsHref } from '../zones/models/zone-model'

import {
    assessAll,
    dnsProviderProblem,
    domainsInUse,
    type DomainEntry,
} from './domain-model'

/**
 * What the Domains tab reads: the platform's public domain, the tree of groups (who uses which
 * domain), and this account's zones. Each wraps an existing read; the one write is a tree setting.
 */

export type DomainsSource = 'loading' | 'error' | 'ready'

export function useDomainsData(providerId: string) {
    const tree = useTree()
    const overview = useNetworkOverview()
    const zones = useNetworkDnsZones(providerId)

    const publicDomain = overview.data?.settings?.publicDomain ?? null
    const treeStatus: DomainsSource = tree.restored
        ? 'ready'
        : tree.isError
          ? 'error'
          : 'loading'

    const rows = useMemo(
        () => domainsInUse(tree.state, publicDomain),
        [tree.state, publicDomain]
    )

    const zoneList = zones.data?.zones
    /** Null while the zones are not known: a failed or unfinished read is not "no zones". */
    const entries: DomainEntry[] | null = useMemo(
        () =>
            zoneList === undefined || (zones.data?.notChecked.length ?? 0) > 0
                ? null
                : assessAll(rows, zoneList, providerId),
        [rows, zoneList, zones.data?.notChecked, providerId]
    )

    const root = rootGroup(tree.state)
    const rootPath = root === undefined ? '' : pathOfGroup(tree.state, root.id)

    const apply = tree.apply
    const state = tree.state
    const writeDnsProvider = useCallback(
        (nodeId: string, providerId_: string, label: string): void => {
            apply(
                (current) =>
                    setSetting(
                        current,
                        nodeId,
                        'domains.dnsProvider',
                        providerId_
                    ),
                label
            )
        },
        [apply]
    )
    const problemFor = useCallback(
        (nodeId: string, providerId_: string) =>
            dnsProviderProblem(state, nodeId, providerId_),
        [state]
    )

    return {
        treeStatus,
        refetchTree: tree.refetch,
        overviewFailed: overview.isError && overview.data === undefined,
        overviewPending: overview.isPending,
        publicDomain,
        entries,
        zones,
        zoneNames: zoneList?.map((zone) => zone.name) ?? [],
        rootSettingsHref: rootPath === '' ? null : groupDomainsHref(rootPath),
        writeDnsProvider,
        problemFor,
    }
}
