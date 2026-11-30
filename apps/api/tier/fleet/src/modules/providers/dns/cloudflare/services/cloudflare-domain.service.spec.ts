import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
} from './cloudflare-dns-provider.service'
import {
    CloudflareDomainService,
    type DomainState,
    parentDomainOf,
} from './cloudflare-domain.service'

const zone = (name: string) => ({
    id: `zone-${name}`,
    name,
    status: 'active',
    nameServers: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
})

/** A DNS account whose zones/records are the maps below. */
function dnsWorld(initialZones: string[] = []) {
    const zones = new Map(initialZones.map((name) => [name, zone(name)]))
    const records: {
        name: string
        content: string
        comment?: string
        tags?: string[]
    }[] = []
    const created: { name: string; comment?: string }[] = []

    const dns = {
        findZoneByName: (_account: unknown, name: string) =>
            Effect.succeed(zones.get(name) ?? null),
        listRecordsFiltered: () =>
            Effect.succeed({
                records: records.map((record, index) => ({
                    id: `r-${String(index)}`,
                    zoneId: 'zone-sebille.net',
                    type: 'NS',
                    ttl: 1,
                    proxied: false,
                    ...record,
                })),
                total: records.length,
                page: 1,
                pageSize: 50,
            }),
        createRecord: (
            _account: unknown,
            input: {
                name: string
                content: string
                comment?: string
                tags?: string[]
            }
        ) => {
            created.push({
                name: input.name,
                ...(input.comment === undefined
                    ? {}
                    : { comment: input.comment }),
            })
            records.push({
                name: `${input.name}.sebille.net`,
                content: input.content,
                ...(input.comment === undefined
                    ? {}
                    : { comment: input.comment }),
                ...(input.tags === undefined ? {} : { tags: input.tags }),
            })
            return Effect.succeed({ id: `r-${String(created.length)}` })
        },
    } as unknown as CloudflareDnsProviderServiceShape

    return { dns, created, records }
}

type DomainService = {
    inspect: (
        providerId: string,
        domain: string
    ) => Effect.Effect<DomainState, unknown>
    prepare: (
        providerId: string,
        domain: string
    ) => Effect.Effect<DomainState, unknown>
}

/** The fake world covers the DNS collaborator; the rest of the requirement channel is a type. */
const service = (dns: CloudflareDnsProviderServiceShape) =>
    provideTo(new CloudflareDomainService.live(), (effect) =>
        effect.pipe(Effect.provideService(CloudflareDnsProviderService, dns))
    ) as unknown as DomainService

/** Run a spec effect; the fake world discharges the runtime requirements. */
const run = <A>(effect: Effect.Effect<A, unknown>) =>
    Effect.runPromise(effect as Effect.Effect<A>)

describe('CloudflareDomainService', () => {
    it('reads the parent one label up and refuses a host without one', () => {
        expect(parentDomainOf('deployer.sebille.net')).toBe('sebille.net')
        expect(parentDomainOf('sebille.net')).toBeNull()
        expect(parentDomainOf('localhost')).toBeNull()
    })

    it('reports a domain this account owns as a zone', async () => {
        const { dns } = dnsWorld(['sebille.net'])
        const state = await run(service(dns).inspect('acc-1', 'sebille.net'))
        expect(state.status).toBe('zone')
        expect(state.zone?.name).toBe('sebille.net')
    })

    it('reports a delegable parent when only the parent is a zone', async () => {
        const { dns } = dnsWorld(['sebille.net'])
        const state = await run(
            service(dns).inspect('acc-1', 'deployer.sebille.net')
        )
        expect(state.status).toBe('parent-zone')
        expect(state.parent?.name).toBe('sebille.net')
        expect(state.detail).toMatch(/Enterprise plan/)
    })

    it('errors when this account owns neither the domain nor its parent', async () => {
        const { dns } = dnsWorld([])
        const state = await run(
            service(dns).inspect('acc-1', 'deployer.sebille.net')
        )
        expect(state.status).toBe('missing')
        expect(state.detail).toMatch(/Neither/)
    })

    it('writes the delegation for a zone that exists but is not delegated', async () => {
        const { dns, created } = dnsWorld([
            'sebille.net',
            'deployer.sebille.net',
        ])
        const state = await run(
            service(dns).prepare('acc-1', 'deployer.sebille.net')
        )

        expect(state.status).toBe('zone')
        expect(state.delegation).toEqual([
            'ada.ns.cloudflare.com',
            'bob.ns.cloudflare.com',
        ])
        expect(state.managedByDeployer).toBe(true)
        expect(created).toHaveLength(2)
        expect(created.every((record) => record.name === 'deployer')).toBe(true)
        expect(
            created.every((record) => record.comment === 'managed by deployer')
        ).toBe(true)
    })

    it('refuses to create a subdomain zone (Cloudflare API limitation)', async () => {
        const { dns } = dnsWorld(['sebille.net'])
        const error = await run(
            Effect.flip(service(dns).prepare('acc-1', 'deployer.sebille.net'))
        )
        expect((error as { message: string }).message).toMatch(
            /only allows subdomain zones on the Enterprise plan/
        )
    })

    it('refuses to fight a delegation this account does not own', async () => {
        const { dns, records } = dnsWorld(['sebille.net'])
        records.push({
            name: 'deployer.sebille.net',
            content: 'ns1.elsewhere.net',
        })

        const error = await run(
            Effect.flip(service(dns).prepare('acc-1', 'deployer.sebille.net'))
        )
        expect((error as { message: string }).message).toMatch(
            /nameservers this account does not own/
        )
    })
})
