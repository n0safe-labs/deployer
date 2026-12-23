import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    DnsProviderRegistryService,
    type DnsProviderRegistryServices,
} from '@/shared/dns/dns-provider-registry.service'
import {
    DEPLOYER_DNS_COMMENT,
    type CreateDnsRecordInput,
    type DnsProviderAccountRef,
    type DnsProviderRecord,
} from '@/shared/dns/dns-provider.interface'

import { MeshGatewayRefused } from './mesh-gateway.errors'
import {
    MeshGatewayDnsPort,
    type MeshGatewayDnsPublishInput,
    type MeshGatewayDnsShape,
} from './mesh-gateway.ports'

const INPUT: MeshGatewayDnsPublishInput = {
    name: '*.apps.example.com',
    domain: 'apps.example.com',
    addresses: ['203.0.113.10', '203.0.113.11'],
}

const ACCOUNT: DnsProviderAccountRef = {
    providerId: 'acct-1',
    providerType: 'fake',
}

class FakeDnsRegistry {
    records: DnsProviderRecord[] = []
    createCalls: CreateDnsRecordInput[] = []
    deleteCalls: string[] = []
    failOnCreateCall: number | null = null
    noIdOnCreateCall: number | null = null
    dropContent: string | null = null
    addConflictOnCreate = false
    failDeleteIds = new Set<string>()
    private nextId = 0
    private conflictAdded = false

    private record(input: CreateDnsRecordInput, id: string): DnsProviderRecord {
        return {
            id,
            zoneId: input.zoneId,
            name: input.name,
            type: input.type,
            content: input.content,
            ttl: input.ttl ?? 300,
            proxied: input.proxied ?? false,
            comment: input.comment ?? null,
        }
    }

    listProviderTypes(): Effect.Effect<string[]> {
        return Effect.succeed(['fake'])
    }

    listAccounts(): Effect.Effect<DnsProviderAccountRef[]> {
        return Effect.succeed([ACCOUNT])
    }

    listZones(): Effect.Effect<never[]> {
        return Effect.succeed([])
    }

    findZoneForHostname(): Effect.Effect<{
        zoneId: string
        zoneName: string
    }> {
        return Effect.succeed({ zoneId: 'zone-1', zoneName: 'example.com' })
    }

    listRecords(): Effect.Effect<DnsProviderRecord[]> {
        return Effect.succeed(this.records.map((record) => ({ ...record })))
    }

    createRecord(
        _account: DnsProviderAccountRef,
        input: CreateDnsRecordInput
    ): Effect.Effect<DnsProviderRecord> {
        this.createCalls.push(input)
        const call = this.createCalls.length
        if (this.failOnCreateCall === call) {
            return Effect.fail(new Error('provider create failed'))
        }
        this.nextId += 1
        const id =
            this.noIdOnCreateCall === call ? '' : `rec-${String(this.nextId)}`
        const record = this.record(input, id)
        if (id !== '' && this.dropContent !== input.content) {
            this.records.push({ ...record })
        }
        if (this.addConflictOnCreate && !this.conflictAdded) {
            this.conflictAdded = true
            this.records.push({
                id: 'foreign-1',
                zoneId: input.zoneId,
                name: input.name,
                type: 'CNAME',
                content: 'other.example.com',
                ttl: 300,
                proxied: false,
                comment: null,
            })
        }
        return Effect.succeed(record)
    }

    deleteRecord(
        _account: DnsProviderAccountRef,
        _zoneId: string,
        recordId: string
    ): Effect.Effect<void> {
        this.deleteCalls.push(recordId)
        if (this.failDeleteIds.has(recordId)) {
            return Effect.fail(new Error(`delete failed for ${recordId}`))
        }
        this.records = this.records.filter((record) => record.id !== recordId)
        return Effect.void
    }
}

const provideRegistry = <A, E>(
    effect: Effect.Effect<A, E, DnsProviderRegistryServices>,
    registry: FakeDnsRegistry
): Effect.Effect<A, E> =>
    effect.pipe(
        Effect.provideService(DnsProviderRegistryService, registry as never)
    ) as Effect.Effect<A, E>

const publishExit = (
    port: MeshGatewayDnsShape,
    registry: FakeDnsRegistry,
    input: MeshGatewayDnsPublishInput = INPUT
) =>
    Effect.runPromiseExit(
        provideRegistry(port.publish(input), registry) as Effect.Effect<
            void,
            unknown
        >
    )

const refusalOf = async (
    port: MeshGatewayDnsShape,
    registry: FakeDnsRegistry,
    input: MeshGatewayDnsPublishInput = INPUT
): Promise<MeshGatewayRefused> => {
    const exit = await publishExit(port, registry, input)
    expect(Exit.isFailure(exit)).toBe(true)
    if (!Exit.isFailure(exit)) throw new Error('expected failure')
    const error = Cause.squash(exit.cause)
    expect(error).toBeInstanceOf(MeshGatewayRefused)
    return error as MeshGatewayRefused
}

describe('MeshGatewayDnsPort publish', () => {
    it('publishes the desired A set and stays idempotent on repeat', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()

        const first = await publishExit(port, registry)
        expect(Exit.isSuccess(first)).toBe(true)
        expect(registry.createCalls.map((call) => call.content)).toEqual([
            '203.0.113.10',
            '203.0.113.11',
        ])
        expect(
            registry.createCalls.every(
                (call) => call.comment === DEPLOYER_DNS_COMMENT
            )
        ).toBe(true)
        expect(registry.records.map((record) => record.content).sort()).toEqual(
            ['203.0.113.10', '203.0.113.11']
        )

        const second = await publishExit(port, registry)
        expect(Exit.isSuccess(second)).toBe(true)
        expect(registry.createCalls).toHaveLength(2)
        expect(registry.deleteCalls).toEqual([])
        expect(registry.records).toHaveLength(2)
    })

    it('deletes created records and refuses when creating the second address fails', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()
        registry.failOnCreateCall = 2

        const error = await refusalOf(port, registry)
        expect(error).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns',
        })
        expect(error.manualPath).toContain('A *.apps.example.com')
        expect(error.reason).toContain('provider create failed')
        expect(registry.deleteCalls).toEqual(['rec-1'])
        expect(registry.records).toEqual([])
    })

    it('deletes created records and refuses when the provider returns no record id', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()
        registry.noIdOnCreateCall = 2

        const error = await refusalOf(port, registry)
        expect(error).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns',
        })
        expect(error.reason).toContain('returned no record')
        expect(registry.deleteCalls).toEqual(['rec-1'])
        expect(registry.records).toEqual([])
    })

    it('deletes created records and refuses when post-write verification finds a missing address', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()
        registry.dropContent = '203.0.113.11'

        const error = await refusalOf(port, registry)
        expect(error).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns',
        })
        expect(error.reason).toContain('does not serve A')
        expect(registry.deleteCalls).toEqual(['rec-1', 'rec-2'])
        expect(registry.records).toEqual([])
    })

    it('deletes created records and refuses when post-write verification finds conflicting records', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()
        registry.addConflictOnCreate = true

        const error = await refusalOf(port, registry)
        expect(error).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns',
        })
        expect(error.reason).toContain('conflicting record(s)')
        expect(registry.deleteCalls).toEqual(['rec-1', 'rec-2'])
        expect(registry.records.map((record) => record.id)).toEqual([
            'foreign-1',
        ])
    })

    it('includes rollback cleanup failures in the typed refusal', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()
        registry.failOnCreateCall = 2
        registry.failDeleteIds.add('rec-1')

        const error = await refusalOf(port, registry)
        expect(error).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns',
        })
        expect(error.reason).toContain('provider create failed')
        expect(error.reason).toContain('Cleanup failed')
        expect(error.reason).toContain('delete failed for rec-1')
        expect(registry.deleteCalls).toEqual(['rec-1'])
    })

    it('preserves pre-existing matching records when a later create fails', async () => {
        const port = new MeshGatewayDnsPort.live()
        const registry = new FakeDnsRegistry()
        registry.records.push({
            id: 'existing-1',
            zoneId: 'zone-1',
            name: INPUT.name,
            type: 'A',
            content: '203.0.113.10',
            ttl: 1,
            proxied: false,
            comment: DEPLOYER_DNS_COMMENT,
        })
        registry.failOnCreateCall = 1

        const error = await refusalOf(port, registry)
        expect(error).toMatchObject({
            code: 'dns_unavailable',
            dependency: 'dns',
        })
        expect(registry.createCalls.map((call) => call.content)).toEqual([
            '203.0.113.11',
        ])
        expect(registry.deleteCalls).toEqual([])
        expect(registry.records.map((record) => record.content)).toEqual([
            '203.0.113.10',
        ])
    })
})
