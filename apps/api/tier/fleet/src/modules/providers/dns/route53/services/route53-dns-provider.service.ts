/**
 * Route 53 DNS provider — the second adapter behind the DNS registry.
 *
 * Route 53 has no SDK in this repository and no per-record id. This adapter therefore:
 *   - signs requests with SigV4 (`route53-sigv4.ts`),
 *   - parses the XML API with small pure helpers (`route53-xml.ts`),
 *   - synthesizes a stable record id from name/type/content (the id a delete needs),
 *   - writes ALIAS records when the caller supplies `aliasHostedZoneId` (Route 53 refuses
 *     a CNAME at the zone apex, so the planner flattens or aliases before it gets here).
 *
 * Credentials live encrypted on the `dns_providers` row and never leave this module.
 */
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { attempt } from '@deployer/shared/core/utils/effects'

import { FleetInvalid, FleetUpstreamFailed } from '@/core/fleet.errors'

import {
    DnsProvidersStore,
    type DnsProvidersStoreShape,
} from '../../../../../shared/dns/repositories/dns-providers.repository'

import { signAwsRequest } from './route53-sigv4'
import {
    buildChangeBatchXml,
    parseHostedZones,
    parseResourceRecordSets,
    type Route53Change,
} from './route53-xml'

import type {
    CreateDnsRecordInput,
    DnsProviderAccountRef,
    DnsProviderRecord,
    DnsProviderZone,
} from '../../../../../shared/dns/dns-provider.interface'

const PROVIDER_TYPE = 'route53'
const API_VERSION = '2013-04-01'
const DEFAULT_ENDPOINT = 'https://route53.amazonaws.com'

const credentialsSchema = z.object({
    accessKeyId: z.string().min(1),
    secretAccessKey: z.string().min(1),
    sessionToken: z.string().optional().nullable(),
})

const configSchema = z.looseObject({
    region: z.string().optional().nullable(),
    endpoint: z.string().optional().nullable(),
    hostedZoneId: z.string().optional().nullable(),
})

export type Route53DnsProviderRequirements =
    DnsProvidersStore | RequirementsOf<DnsProvidersStoreShape>

export type Route53DnsProviderServiceShape = {
    readonly listAccounts: () => Effect.Effect<
        DnsProviderAccountRef[],
        unknown,
        Route53DnsProviderRequirements
    >
    readonly listZones: (
        account: DnsProviderAccountRef
    ) => Effect.Effect<
        DnsProviderZone[],
        unknown,
        Route53DnsProviderRequirements
    >
    readonly findZoneForHostname: (
        account: DnsProviderAccountRef,
        hostname: string
    ) => Effect.Effect<
        { zoneId: string; zoneName: string } | null,
        unknown,
        Route53DnsProviderRequirements
    >
    readonly listRecords: (
        account: DnsProviderAccountRef,
        zoneId: string
    ) => Effect.Effect<
        DnsProviderRecord[],
        unknown,
        Route53DnsProviderRequirements
    >
    readonly createRecord: (
        account: DnsProviderAccountRef,
        input: CreateDnsRecordInput
    ) => Effect.Effect<
        DnsProviderRecord,
        unknown,
        Route53DnsProviderRequirements
    >
    readonly deleteRecord: (
        account: DnsProviderAccountRef,
        zoneId: string,
        recordId: string
    ) => Effect.Effect<void, unknown, Route53DnsProviderRequirements>
}

type Route53RecordId = {
    readonly name: string
    readonly type: string
    readonly content: string
    readonly aliasHostedZoneId?: string
}

const encodeRecordId = (record: Route53RecordId): string =>
    Buffer.from(JSON.stringify(record), 'utf8').toString('base64url')

const decodeRecordId = (value: string): Route53RecordId | null => {
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(value, 'base64url').toString('utf8')
        )
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            typeof (parsed as Route53RecordId).name !== 'string' ||
            typeof (parsed as Route53RecordId).type !== 'string' ||
            typeof (parsed as Route53RecordId).content !== 'string'
        ) {
            return null
        }
        return parsed as Route53RecordId
    } catch {
        return null
    }
}

const zoneIdOf = (value: string): string =>
    value.split('/').filter(Boolean).at(-1) ?? value

/** The longest zone name that is the hostname itself or a suffix of it. */
const zoneFor = (
    hostname: string,
    zones: readonly DnsProviderZone[]
): DnsProviderZone | null => {
    const clean =
        hostname
            .replace(/^https?:\/\//, '')
            .split('/')[0]
            ?.toLowerCase()
            .replace(/\.$/, '') ?? hostname.toLowerCase()
    let best: DnsProviderZone | null = null
    for (const zone of zones) {
        const name = zone.name.toLowerCase()
        if (clean === name || clean.endsWith(`.${name}`)) {
            if (best === null || name.length > best.name.length) best = zone
        }
    }
    return best
}

type Route53Row = {
    readonly id: string
    readonly providerType: string
    readonly isActive: boolean
    readonly credentials: string
    readonly config: unknown
}

const rowFor = (store: DnsProvidersStoreShape, providerId: string) =>
    Effect.gen(function* () {
        const row = (yield* store.findById(providerId)) as Route53Row | null
        if (row === null) {
            return yield* new FleetInvalid({
                reason: `DNS provider not found: ${providerId}`,
            })
        }
        if (row.providerType !== PROVIDER_TYPE) {
            return yield* new FleetInvalid({
                reason: `DNS provider '${providerId}' is a ${row.providerType} account, not a Route 53 one`,
            })
        }
        if (!row.isActive) {
            return yield* new FleetInvalid({
                reason: `DNS provider is inactive: ${providerId}`,
            })
        }
        const credentials = credentialsSchema.safeParse(
            safeJson(row.credentials)
        )
        if (!credentials.success) {
            return yield* new FleetInvalid({
                reason: `Route 53 provider ${providerId} has no usable access key credentials`,
            })
        }
        const config = configSchema.safeParse(
            typeof row.config === 'object' && row.config !== null
                ? row.config
                : {}
        )
        return {
            credentials: credentials.data,
            config: config.success ? config.data : {},
        }
    })

function safeJson(value: string): unknown {
    try {
        return JSON.parse(value)
    } catch {
        return null
    }
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** One signed Route 53 HTTP call; credentials are read from the provider row at call time. */
function request(
    http: typeof fetch,
    providerId: string,
    path: string,
    options: {
        method?: 'GET' | 'POST'
        query?: Record<string, string>
        body?: string
    } = {}
): Effect.Effect<
    { status: number; text: string },
    unknown,
    Route53DnsProviderRequirements
> {
    return Effect.gen(function* () {
        const store = yield* DnsProvidersStore
        const row = yield* rowFor(store, providerId)
        const endpointConfig = row.config.endpoint?.trim()
        const endpoint =
            endpointConfig !== undefined && endpointConfig !== ''
                ? endpointConfig
                : DEFAULT_ENDPOINT
        const url = new URL(
            `${endpoint.replace(/\/$/, '')}/${API_VERSION}${path}`
        )
        for (const [key, value] of Object.entries(options.query ?? {})) {
            url.searchParams.set(key, value)
        }
        const body = options.body ?? ''
        const headers = signAwsRequest({
            method: options.method ?? 'GET',
            url,
            body,
            credentials: row.credentials,
            region: row.config.region ?? undefined,
        })
        const response = yield* attempt(() =>
            http(url, {
                method: options.method ?? 'GET',
                headers: {
                    ...headers,
                    ...(body === '' ? {} : { 'Content-Type': 'text/xml' }),
                },
                ...(body === '' ? {} : { body }),
            })
        )
        const text = yield* attempt(() => response.text())
        return { status: response.status, text }
    })
}

/**
 * The service. The HTTP transport is a constructor argument so a spec can answer the AWS
 * XML without a network; production uses the platform `fetch`.
 */
export class Route53DnsProviderService extends Context.Service<
    Route53DnsProviderService,
    Route53DnsProviderServiceShape
>()('fleet/Route53DnsProviderService') {
    static readonly live = class Route53DnsProviderServiceImpl implements Route53DnsProviderServiceShape {
        constructor(private readonly http: typeof fetch = fetch) {}

        listAccounts(): ReturnType<
            Route53DnsProviderServiceShape['listAccounts']
        > {
            return Effect.gen(function* () {
                const store = yield* DnsProvidersStore
                const rows = (yield* store.list(PROVIDER_TYPE)) as Route53Row[]
                return rows
                    .filter((row) => row.isActive)
                    .map((row): DnsProviderAccountRef => ({
                        providerId: row.id,
                        providerType: PROVIDER_TYPE,
                    }))
            })
        }

        listZones(
            account: DnsProviderAccountRef
        ): ReturnType<Route53DnsProviderServiceShape['listZones']> {
            const http = this.http
            return Effect.gen(function* () {
                const zones: DnsProviderZone[] = []
                let marker: string | null = null
                for (let page = 0; page < 20; page += 1) {
                    const response: { status: number; text: string } =
                        yield* request(
                            http,
                            account.providerId,
                            '/hostedzone',
                            {
                                query: {
                                    maxitems: '100',
                                    ...(marker === null ? {} : { marker }),
                                },
                            }
                        )
                    if (response.status >= 400) {
                        return yield* new FleetUpstreamFailed({
                            reason: `Route 53 list zones failed (HTTP ${String(response.status)}): ${response.text.slice(0, 300)}`,
                        })
                    }
                    zones.push(
                        ...parseHostedZones(response.text).map((zone) => ({
                            id: zone.id,
                            name: zone.name,
                            status: 'active',
                            nameServers: [...zone.nameServers],
                        }))
                    )
                    const next = /<NextMarker>([\s\S]*?)<\/NextMarker>/.exec(
                        response.text
                    )?.[1]
                    const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(
                        response.text
                    )
                    if (!truncated || next === undefined) break
                    marker = next
                }
                return zones
            })
        }

        findZoneForHostname(
            account: DnsProviderAccountRef,
            hostname: string
        ): ReturnType<Route53DnsProviderServiceShape['findZoneForHostname']> {
            const listZones = (ref: DnsProviderAccountRef) =>
                this.listZones(ref)
            return Effect.gen(function* () {
                const zones = yield* listZones(account)
                const zone = zoneFor(hostname, zones)
                return zone === null
                    ? null
                    : { zoneId: zone.id, zoneName: zone.name }
            })
        }

        listRecords(
            account: DnsProviderAccountRef,
            zoneId: string
        ): ReturnType<Route53DnsProviderServiceShape['listRecords']> {
            const http = this.http
            return Effect.gen(function* () {
                const records: DnsProviderRecord[] = []
                let startName: string | null = null
                let startType: string | null = null
                for (let page = 0; page < 50; page += 1) {
                    const response: { status: number; text: string } =
                        yield* request(
                            http,
                            account.providerId,
                            `/hostedzone/${zoneIdOf(zoneId)}/rrset`,
                            {
                                query: {
                                    maxitems: '1000',
                                    ...(startName === null
                                        ? {}
                                        : { name: startName }),
                                    ...(startType === null
                                        ? {}
                                        : { type: startType }),
                                },
                            }
                        )
                    if (response.status >= 400) {
                        return yield* new FleetUpstreamFailed({
                            reason: `Route 53 list records failed (HTTP ${String(response.status)}): ${response.text.slice(0, 300)}`,
                        })
                    }
                    const sets = parseResourceRecordSets(response.text)
                    for (const set of sets) {
                        if (set.alias !== null) {
                            records.push({
                                id: encodeRecordId({
                                    name: set.name,
                                    type: set.type,
                                    content: set.alias.dnsName,
                                    aliasHostedZoneId: set.alias.hostedZoneId,
                                }),
                                zoneId,
                                name: set.name,
                                // Route 53's wire type is A/AAAA; the id carries the alias flag.
                                type: set.type,
                                content: set.alias.dnsName,
                                ttl: 0,
                                proxied: false,
                            })
                            continue
                        }
                        for (const content of set.contents) {
                            records.push({
                                id: encodeRecordId({
                                    name: set.name,
                                    type: set.type,
                                    content,
                                }),
                                zoneId,
                                name: set.name,
                                type: set.type,
                                content,
                                ttl: set.ttl,
                                proxied: false,
                            })
                        }
                    }
                    const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(
                        response.text
                    )
                    const last = sets.at(-1)
                    if (!truncated || last === undefined) break
                    startName = last.name
                    startType = last.type
                }
                return records
            })
        }

        createRecord(
            account: DnsProviderAccountRef,
            input: CreateDnsRecordInput
        ): ReturnType<Route53DnsProviderServiceShape['createRecord']> {
            const http = this.http
            return Effect.gen(function* () {
                const alias =
                    input.type === 'ALIAS'
                        ? input.aliasHostedZoneId === undefined
                            ? null
                            : {
                                  dnsName: input.content,
                                  hostedZoneId: input.aliasHostedZoneId,
                              }
                        : null
                if (input.type === 'ALIAS' && alias === null) {
                    return yield* new FleetInvalid({
                        reason: `ALIAS ${input.name} needs the target hosted zone id; Route 53 cannot guess it from ${input.content}`,
                    })
                }
                const change: Route53Change = {
                    action: 'UPSERT',
                    name: input.name,
                    // Route 53's ResourceRecordSet type is the address type even for an alias.
                    type: input.type === 'ALIAS' ? 'A' : input.type,
                    ...(alias === null
                        ? {
                              ttl: input.ttl ?? 300,
                              contents: [input.content],
                          }
                        : { alias }),
                    ...(input.comment === undefined
                        ? {}
                        : { comment: input.comment }),
                }
                const response: { status: number; text: string } =
                    yield* request(
                        http,
                        account.providerId,
                        `/hostedzone/${zoneIdOf(input.zoneId)}/rrset/`,
                        {
                            method: 'POST',
                            body: buildChangeBatchXml(change),
                        }
                    )
                if (response.status >= 400) {
                    return yield* new FleetUpstreamFailed({
                        reason: `Route 53 create ${input.type} ${input.name} failed (HTTP ${String(response.status)}): ${response.text.slice(0, 300)}`,
                    })
                }
                return {
                    id: encodeRecordId({
                        name: input.name,
                        type: input.type,
                        content: input.content,
                        ...(input.aliasHostedZoneId === undefined
                            ? {}
                            : {
                                  aliasHostedZoneId: input.aliasHostedZoneId,
                              }),
                    }),
                    zoneId: input.zoneId,
                    name: input.name,
                    type: input.type,
                    content: input.content,
                    ttl: input.ttl ?? 300,
                    proxied: false,
                }
            })
        }

        deleteRecord(
            account: DnsProviderAccountRef,
            zoneId: string,
            recordId: string
        ): ReturnType<Route53DnsProviderServiceShape['deleteRecord']> {
            const http = this.http
            return Effect.gen(function* () {
                const record = decodeRecordId(recordId)
                if (record === null) {
                    return yield* new FleetInvalid({
                        reason: `Route 53 record id is not one this platform issued: ${recordId}`,
                    })
                }
                const change: Route53Change = {
                    action: 'DELETE',
                    name: record.name,
                    type: record.type,
                    ...(record.aliasHostedZoneId !== undefined
                        ? {
                              alias: {
                                  dnsName: record.content,
                                  hostedZoneId: record.aliasHostedZoneId,
                              },
                          }
                        : {
                              ttl: 300,
                              contents: [record.content],
                          }),
                }
                const response: { status: number; text: string } =
                    yield* request(
                        http,
                        account.providerId,
                        `/hostedzone/${zoneIdOf(zoneId)}/rrset/`,
                        {
                            method: 'POST',
                            body: buildChangeBatchXml(change),
                        }
                    )
                if (response.status >= 400) {
                    return yield* new FleetUpstreamFailed({
                        reason: `Route 53 delete ${record.type} ${record.name} failed (HTTP ${String(response.status)}): ${response.text.slice(0, 300)}`,
                    })
                }
            })
        }
    }

    /** Exposed for the error message only; the adapter has no state. */
    static describeError(error: unknown): string {
        return describe(error)
    }
}
