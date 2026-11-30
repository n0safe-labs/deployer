'use client'

import { useEffect } from 'react'

import { createStore, nextId, useStore } from '@/mocks/store'

import {
    addGrants,
    bindProjects,
    disconnectConsumer,
    hasUnboundSlots,
    revokeGrant,
    SLOT,
    type GrantScope,
    type SharedConsumer,
    type SharedPort,
    type SharedService,
} from './shared'

/**
 * The company's shared services, as preview data. There is no backend for global services yet,
 * so they live in memory for the tab (a reload starts again from the seed). The seed points at
 * `slot:N`; `useBoundSharedServices` swaps those for the REAL projects once they are read.
 */

function seed(): SharedService[] {
    const grant = (id: string, slot: number, scope: GrantScope) => ({
        id,
        projectId: `${SLOT}${String(slot)}`,
        projectName: 'Sample project',
        scope,
    })
    const consumer = (
        id: string,
        slot: number,
        serviceName: string,
        envKind: SharedConsumer['envKind'],
        envName: string
    ): SharedConsumer => ({
        id,
        projectId: `${SLOT}${String(slot)}`,
        projectName: 'Sample project',
        serviceName,
        envKind,
        envName,
    })
    const owner = (slot: number) => ({ ownerProjectId: `${SLOT}${String(slot)}`, ownerName: 'Sample project' })
    return [
        {
            id: 'shared-postgres',
            name: 'shared-postgres',
            description: 'The company database server. One cluster, a schema per consuming service.',
            image: 'postgres:16',
            ...owner(0),
            exposure: 'global',
            ports: [{ name: 'postgres', number: 5432, protocol: 'tcp' }],
            status: 'live',
            backing: 'production',
            grants: [grant('g-pg-0', 0, 'all'), grant('g-pg-1', 1, 'production')],
            consumers: [
                consumer('c-pg-0', 0, 'api', 'production', 'production'),
                consumer('c-pg-1', 1, 'billing', 'production', 'production'),
                consumer('c-pg-2', 0, 'api', 'staging', 'staging'),
            ],
        },
        {
            id: 'shared-redis',
            name: 'shared-redis',
            description: 'Cache and rate-limit counters for services that do not need their own.',
            image: 'redis:7',
            ...owner(0),
            exposure: 'global',
            ports: [{ name: 'redis', number: 6379, protocol: 'tcp' }],
            status: 'live',
            backing: 'non-production',
            grants: [grant('g-rd-0', 0, 'all'), grant('g-rd-1', 1, 'non-production')],
            consumers: [consumer('c-rd-0', 1, 'billing', 'staging', 'staging')],
        },
        {
            id: 'mailpit',
            name: 'mailpit',
            description: 'Catches outgoing mail from non-production environments and shows it in a web inbox.',
            image: 'axllent/mailpit:latest',
            ...owner(1),
            exposure: 'global',
            ports: [
                { name: 'smtp', number: 1025, protocol: 'tcp' },
                { name: 'web', number: 8025, protocol: 'http' },
            ],
            status: 'live',
            backing: 'non-production',
            grants: [grant('g-mp-0', 0, 'non-production'), grant('g-mp-1', 1, 'non-production')],
            consumers: [
                consumer('c-mp-0', 0, 'api', 'staging', 'staging'),
                consumer('c-mp-1', 1, 'billing', 'development', 'development'),
            ],
        },
        {
            id: 'grafana',
            name: 'grafana',
            description: 'Dashboards over the metrics every project exports.',
            image: 'grafana/grafana:11',
            ...owner(0),
            exposure: 'global',
            ports: [{ name: 'web', number: 3000, protocol: 'http' }],
            status: 'live',
            backing: 'production',
            grants: [grant('g-gf-0', 0, 'production'), grant('g-gf-1', 1, 'production')],
            consumers: [consumer('c-gf-0', 0, 'api', 'production', 'production')],
        },
        {
            id: 'vault-agent',
            name: 'vault-agent',
            description: 'Hands short-lived secrets to services that ask for them.',
            image: 'hashicorp/vault:1.17',
            ...owner(1),
            exposure: 'global',
            ports: [{ name: 'vault', number: 8200, protocol: 'https' }],
            status: 'idle',
            backing: 'production',
            grants: [grant('g-vt-0', 1, 'production')],
            consumers: [],
        },
        {
            id: 'artifact-registry',
            name: 'artifact-registry',
            description: 'Private registry for the images every project builds.',
            image: 'registry:2',
            ...owner(1),
            exposure: 'global',
            ports: [{ name: 'registry', number: 5000, protocol: 'https' }],
            status: 'live',
            backing: 'non-production',
            grants: [grant('g-ar-0', 0, 'all'), grant('g-ar-1', 1, 'all')],
            consumers: [consumer('c-ar-0', 0, 'api', 'development', 'development')],
        },
    ]
}

export const sharedStore = createStore(seed)

// ── reads ────────────────────────────────────────────────────────────────────

export function useSharedServices(): SharedService[] {
    return useStore(sharedStore)
}

/** Binds the seed to the real projects once, as soon as they are known. */
export function useBindSharedToProjects(projects: readonly { id: string; name: string }[] | undefined) {
    useEffect(() => {
        if (!projects || projects.length === 0) return
        const current = sharedStore.get()
        if (hasUnboundSlots(current)) sharedStore.set(bindProjects(current, projects))
    }, [projects])
}

// ── writes (each one pure function from ./shared, applied to the store) ──────

export function shareService(input: {
    name: string
    description: string
    image: string
    ownerProjectId: string
    ownerName: string
    ports: SharedPort[]
    backing: SharedService['backing']
    grants: { projects: { id: string; name: string }[]; scope: GrantScope }
}): string {
    const id = nextId('shared')
    const base: SharedService = {
        id,
        name: input.name,
        description: input.description,
        image: input.image,
        ownerProjectId: input.ownerProjectId,
        ownerName: input.ownerName,
        exposure: 'global',
        ports: input.ports,
        status: 'live',
        backing: input.backing,
        grants: [],
        consumers: [],
    }
    const withGrants =
        input.grants.projects.length === 0
            ? base
            : addGrants(base, input.grants.projects, input.grants.scope, (index) => nextId(`grant${String(index)}`))
    sharedStore.update((all) => [...all, withGrants])
    return id
}

export function grantAccess(serviceId: string, projects: { id: string; name: string }[], scope: GrantScope) {
    sharedStore.update((all) =>
        all.map((service) =>
            service.id === serviceId
                ? addGrants(service, projects, scope, (index) => nextId(`grant${String(index)}`))
                : service
        )
    )
}

/** Returns how many consumers lost their connection with the grant. */
export function revokeAccess(serviceId: string, grantId: string): number {
    let disconnected = 0
    sharedStore.update((all) =>
        all.map((service) => {
            if (service.id !== serviceId) return service
            const result = revokeGrant(service, grantId)
            disconnected = result.disconnected.length
            return result.service
        })
    )
    return disconnected
}

export function disconnect(serviceId: string, consumerId: string) {
    sharedStore.update((all) =>
        all.map((service) => (service.id === serviceId ? disconnectConsumer(service, consumerId) : service))
    )
}

export function unshare(serviceId: string) {
    sharedStore.update((all) => all.filter((service) => service.id !== serviceId))
}
