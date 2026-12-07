'use client'

import { useMemo } from 'react'

import { useRoleCatalogue, usePeople } from '@/domains/access/hooks'
import { useFleetOverview } from '@/domains/fleet/hooks'
import { useChannels } from '@/domains/integrations/hooks'
import { CHANNEL_KIND_LABEL } from '@/domains/integrations/model'
import {
    useNetworkDnsProviders,
    useNetworkOverview,
} from '@/domains/network/hooks'
import { hostOf, typeLabel } from '@/domains/registries/model'
import { useSourceConnections } from '@/domains/source/hooks'

import { EMPTY_CONTEXT, type SchemaContext, type SchemaOption } from './types'

/** Everyone who can be named as an owner: the first page is plenty for a pick list. */
const PEOPLE = {
    q: '',
    role: '',
    status: 'all',
    sort: 'name',
    direction: 'asc',
    limit: 100,
    offset: 0,
} as const

/** The region a node reports, from its `region` label, when the platform exposes node labels. */
function regionOf(node: unknown): string | null {
    const labels = (node as { labels?: Record<string, string | null> | null })
        .labels
    const region = labels?.region
    return typeof region === 'string' && region.trim() !== ''
        ? region.trim()
        : null
}

/**
 * The data behind the choices of a schema: the providers that are connected, the regions the
 * nodes sit in, the people who can own things, the roles that can be granted.
 *
 * Each source maps to options whose `value` is a stable id and whose `label` is the name a person
 * knows. A source with no hook yet (secret managers, certificate issuers, teams) is an empty list:
 * the form then says what to connect, in the schema's own words.
 */
export function useSchemaContext(): {
    context: SchemaContext
    isPending: boolean
} {
    const sources = useSourceConnections()
    const dns = useNetworkDnsProviders()
    const network = useNetworkOverview()
    const channels = useChannels()
    const roles = useRoleCatalogue()
    const people = usePeople(PEOPLE)
    const fleet = useFleetOverview()

    const connections = sources.connections
    const dnsProviders = dns.data?.providers
    const channelRows = channels.data?.channels
    const roleRows = roles.data?.roles
    const personRows = people.data?.items
    const nodes = fleet.data?.nodes

    // The public lane answers on a wildcard; a service without its own domain gets a name under it.
    const publicLane = network.data?.lanes.find((lane) => lane.key === 'public')
    const publicHost = publicLane?.hostname?.trim().replace(/^\*\./, '') ?? null

    const context = useMemo<SchemaContext>(() => {
        const git: SchemaOption[] = connections
            .filter(
                (entry) =>
                    (entry.kind === 'github' || entry.kind === 'gitlab') &&
                    entry.active
            )
            .map((entry) => ({
                value: entry.id,
                label: entry.name,
                hint: `${entry.kind === 'github' ? 'GitHub' : 'GitLab'}, ${entry.detail}`,
            }))

        const registry: SchemaOption[] = connections
            .filter((entry) => entry.kind === 'registry' && entry.active)
            .map((entry) => ({
                value: entry.id,
                label: entry.name,
                hint: `${typeLabel((entry.registryType ?? 'custom') as Parameters<typeof typeLabel>[0])}, ${hostOf(entry.detail)}`,
            }))

        const dnsOptions: SchemaOption[] = (dnsProviders ?? []).map(
            (provider) => ({
                value: provider.id,
                label: provider.name,
                hint: provider.providerType,
            })
        )

        const notification: SchemaOption[] = (channelRows ?? []).map(
            (channel) => ({
                value: channel.id,
                label: channel.name,
                hint: `${CHANNEL_KIND_LABEL[channel.kind]}${channel.enabled ? '' : ', switched off'}`,
            })
        )

        const regionCounts = new Map<string, number>()
        for (const node of nodes ?? []) {
            const region = regionOf(node)
            if (region !== null)
                regionCounts.set(region, (regionCounts.get(region) ?? 0) + 1)
        }
        const regions: SchemaOption[] = [...regionCounts.entries()]
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([region, count]) => ({
                value: region,
                label: region,
                hint: count === 1 ? '1 node' : `${String(count)} nodes`,
            }))

        const owners: SchemaOption[] = (personRows ?? []).map((person) => ({
            value: person.id,
            label: person.name,
            hint: person.email,
        }))

        const roleOptions: SchemaOption[] = (roleRows ?? []).map((role) => ({
            value: role.name,
            label: role.label,
            hint: role.isSystem ? 'Built in' : 'Custom',
        }))

        return {
            ...EMPTY_CONTEXT,
            // No secret-manager or certificate-issuer read exists yet: both stay empty.
            providers: {
                ...EMPTY_CONTEXT.providers,
                git,
                registry,
                dns: dnsOptions,
                notification,
            },
            regions,
            owners,
            roles: roleOptions,
            platformHost: publicHost,
        }
    }, [
        connections,
        dnsProviders,
        channelRows,
        roleRows,
        personRows,
        nodes,
        publicHost,
    ])

    const isPending =
        sources.loading ||
        dns.isPending ||
        channels.isPending ||
        roles.isPending ||
        people.isPending ||
        fleet.isPending
    return { context, isPending }
}
