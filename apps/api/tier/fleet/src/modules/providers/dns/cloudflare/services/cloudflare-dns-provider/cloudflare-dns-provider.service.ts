/**
 * Cloudflare DNS Provider — implements the shared `DnsProvider` contract.
 *
 * Owns zone/record operations only. Provider-app storage, credentials and
 * runtime state live in `CloudflareAppService` (the `dns_providers` table);
 * tunnel operations live in `CloudflareTunnelService`. Registered in the
 * `DnsProviderRegistryService` under the key `cloudflare`.
 *
 * Consumers: the Cloudflare controller (HTTP) and PreviewProvisioningService
 * (server-side DNS record creation for preview domains). No domain value ever
 * comes from env vars.
 */
import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { attempt } from '@deployer/shared/core/utils/effects'

import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    CloudflareAppService,
    type CloudflareAppServiceShape,
} from '../cloudflare-app/cloudflare-app.service'
import {
    buildRecordCreateParams,
    buildRecordUpdateParams,
    toDnsRecordShape,
    type SupportedRecordType,
} from '../cloudflare.helpers'

import type {
    CreateDnsRecordInput,
    DnsProviderAccountRef,
    DnsProviderRecord,
    DnsProviderZone,
    UpdateDnsRecordInput,
} from '../../../../../../shared/dns/dns-provider.interface'

const PROVIDER_TYPE = 'cloudflare'

/** The record types this adapter can create and edit; everything else has no write path here. */
function isSupportedRecordType(type: string): type is SupportedRecordType {
    return ['A', 'AAAA', 'CNAME', 'TXT', 'NS'].includes(type)
}

/**
 * Safety cap for a full-zone read: a reconcile that walks every record of a huge zone must stop
 * somewhere, and the lane names it looks for are far inside this.
 */
const MAX_RECORDS = 5000

/** One Cloudflare page of records; the filtered list walks pages itself to read their total. */
const RECORDS_PER_PAGE = 500

/**
 * Cloudflare's offset-paginated responses carry `total_count` in `result_info`; the SDK's
 * `V4PagePaginationArray` type only declares `page`/`per_page`, so the extra field is named here
 * rather than invented when the provider omits it.
 */
type DnsRecordsPageInfo = {
    page?: number
    per_page?: number
    total_count?: number
}

/** What a method here reads from the context: the app service, and what it reads in turn. */
export type CloudflareDnsProviderRequirements =
    CloudflareAppService | RequirementsOf<CloudflareAppServiceShape>

type RecordFilter = {
    type?:
        | 'A'
        | 'AAAA'
        | 'CAA'
        | 'CERT'
        | 'CNAME'
        | 'DNSKEY'
        | 'DS'
        | 'HTTPS'
        | 'LOC'
        | 'MX'
        | 'NAPTR'
        | 'NS'
        | 'OPENPGPKEY'
        | 'PTR'
        | 'SMIMEA'
        | 'SRV'
        | 'SVCB'
        | 'TLSA'
        | 'TXT'
        | 'URI'
    name?: string
    page?: number
    pageSize?: number
}

/** Every zone the account can see. */
const zonesOf = (
    apps: CloudflareAppServiceShape,
    account: DnsProviderAccountRef
) =>
    Effect.gen(function* () {
        const client = yield* apps.buildClient(account.providerId)
        // EVERY page: Cloudflare answers 20 zones by default, and a zone that lives on page two
        // is a zone the screen cannot name. The SDK's page is async-iterable and walks the rest.
        return yield* attempt(async () => {
            const zones: DnsProviderZone[] = []
            for await (const z of client.zones.list({ per_page: 50 })) {
                zones.push({
                    id: z.id,
                    name: z.name,
                    status: z.status ?? 'unknown',
                    nameServers: z.name_servers,
                })
            }
            return zones
        })
    })

/**
 * The app view with the `dnsManagement` feature gate applied.
 *
 * Reads may answer from an account whose flag is off (the browser still names what it holds), but a
 * write must fail loudly instead of reaching Cloudflare with a token the operator has withdrawn from
 * this surface. The message names the switch to turn on, not the raw flag.
 */
export const requireDnsApp = (
    apps: CloudflareAppServiceShape,
    providerId: string
) =>
    Effect.gen(function* () {
        const app = yield* apps.getAppView(providerId)
        if (!app)
            return yield* new FleetNotFound({
                reason: `DNS provider not found: ${providerId}`,
            })
        if (!app.isActive)
            return yield* new FleetInvalid({
                reason: `DNS provider is inactive: ${providerId}`,
            })
        if (!app.features.dnsManagement) {
            return yield* new FleetInvalid({
                reason: `DNS management is not enabled on "${app.name}". Enable "Manage DNS records" first.`,
            })
        }
        return app
    })

/**
 * The zone among `zones` whose name is the longest suffix of `hostname`; null when none covers it.
 */
const zoneFor = (hostname: string, zones: readonly DnsProviderZone[]) => {
    const clean =
        hostname
            .replace(/^https?:\/\//, '')
            .split('/')[0]
            ?.toLowerCase() ?? hostname
    let best: DnsProviderZone | null = null
    for (const zone of zones) {
        const zoneName = zone.name.toLowerCase()
        if (clean === zoneName || clean.endsWith(`.${zoneName}`)) {
            if (!best || zoneName.length > best.name.length) {
                best = zone
            }
        }
    }
    return best ? { zoneId: best.id, zoneName: best.name } : null
}

/**
 * Zone and record operations on a Cloudflare account, as the shared `DnsProvider` contract states
 * them.
 *
 * The app service — the one that holds the credentials and builds the SDK client — is yielded when a
 * method runs, so this is a constant the module provides as `{ provide: CloudflareDnsProviderService,
 * useClass: CloudflareDnsProviderService.live }`.
 */
export type CloudflareDnsProviderServiceShape = {
    readonly listAccounts: () => Effect.Effect<
        DnsProviderAccountRef[],
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly findFirstActiveProvider: () => Effect.Effect<
        DnsProviderAccountRef | null,
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly listZones: (
        account: DnsProviderAccountRef
    ) => Effect.Effect<
        DnsProviderZone[],
        unknown,
        CloudflareDnsProviderRequirements
    >
    /** The zone with exactly this name in the account, or null. */
    readonly findZoneByName: (
        account: DnsProviderAccountRef,
        name: string
    ) => Effect.Effect<
        DnsProviderZone | null,
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly findZoneForHostname: (
        account: DnsProviderAccountRef,
        hostname: string
    ) => Effect.Effect<
        { zoneId: string; zoneName: string } | null,
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly listRecords: (
        account: DnsProviderAccountRef,
        zoneId: string
    ) => Effect.Effect<
        DnsProviderRecord[],
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly listRecordsFiltered: (
        account: DnsProviderAccountRef,
        zoneId: string,
        filter: RecordFilter
    ) => Effect.Effect<
        {
            records: DnsProviderRecord[]
            total: number
            page: number
            pageSize: number
        },
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly createRecord: (
        account: DnsProviderAccountRef,
        input: CreateDnsRecordInput
    ) => Effect.Effect<
        DnsProviderRecord,
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly updateRecord: (
        account: DnsProviderAccountRef,
        input: UpdateDnsRecordInput
    ) => Effect.Effect<
        DnsProviderRecord,
        unknown,
        CloudflareDnsProviderRequirements
    >
    readonly deleteRecord: (
        account: DnsProviderAccountRef,
        zoneId: string,
        recordId: string
    ) => Effect.Effect<void, unknown, CloudflareDnsProviderRequirements>
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class CloudflareDnsProviderService extends Context.Service<
    CloudflareDnsProviderService,
    CloudflareDnsProviderServiceShape
>()('fleet/CloudflareDnsProviderService') {
    static readonly live = class CloudflareDnsProviderServiceImpl implements CloudflareDnsProviderServiceShape {
        // ─── Provider accounts ───────────────────────────────────────────────

        listAccounts(): ReturnType<
            CloudflareDnsProviderServiceShape['listAccounts']
        > {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const views = yield* apps.listApps(PROVIDER_TYPE)
                return views.map((a): DnsProviderAccountRef => ({
                    providerId: a.id,
                    providerType: PROVIDER_TYPE,
                }))
            })
        }

        /**
         * First active provider app with `dnsManagement` enabled and a healthy
         * runtime state. Used when the caller does not pin a specific provider
         * (e.g. preview DNS provisioning).
         */
        findFirstActiveProvider(): ReturnType<
            CloudflareDnsProviderServiceShape['findFirstActiveProvider']
        > {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const views = yield* apps.listApps(PROVIDER_TYPE)
                const active = views.find(
                    (a) =>
                        a.isActive &&
                        a.features.dnsManagement &&
                        a.state?.status === 'ok'
                )
                return active
                    ? ({
                          providerId: active.id,
                          providerType: PROVIDER_TYPE,
                      } satisfies DnsProviderAccountRef)
                    : null
            })
        }

        // ─── Zones ───────────────────────────────────────────────────────────

        listZones(
            account: DnsProviderAccountRef
        ): ReturnType<CloudflareDnsProviderServiceShape['listZones']> {
            return Effect.gen(function* () {
                return yield* zonesOf(yield* CloudflareAppService, account)
            })
        }

        findZoneForHostname(
            account: DnsProviderAccountRef,
            hostname: string
        ): ReturnType<
            CloudflareDnsProviderServiceShape['findZoneForHostname']
        > {
            return Effect.gen(function* () {
                const zones = yield* zonesOf(
                    yield* CloudflareAppService,
                    account
                )
                return zoneFor(hostname, zones)
            })
        }

        findZoneByName(
            account: DnsProviderAccountRef,
            name: string
        ): ReturnType<CloudflareDnsProviderServiceShape['findZoneByName']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const client = yield* apps.buildClient(account.providerId)
                const wanted = name.trim().toLowerCase()
                const page = yield* attempt(() =>
                    client.zones.list({ name: wanted, per_page: 50 })
                )
                const zone = page.result.find(
                    (entry) => entry.name.toLowerCase() === wanted
                )
                return zone === undefined
                    ? null
                    : {
                          id: zone.id,
                          name: zone.name,
                          status: zone.status ?? 'unknown',
                          nameServers: zone.name_servers,
                      }
            })
        }

        // ─── Records ─────────────────────────────────────────────────────────

        listRecords(
            account: DnsProviderAccountRef,
            zoneId: string
        ): ReturnType<CloudflareDnsProviderServiceShape['listRecords']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const client = yield* apps.buildClient(account.providerId)
                // EVERY page, up to the safety cap. This read answers an array with no total, so a
                // zone past MAX_RECORDS is silently truncated here; callers that must report a
                // truthful total use `listRecordsFiltered`.
                return yield* attempt(async () => {
                    const records: DnsProviderRecord[] = []
                    const stream = client.dns.records.list({
                        zone_id: zoneId,
                        per_page: RECORDS_PER_PAGE,
                    })
                    for await (const record of stream) {
                        const shape = toDnsRecordShape(record)
                        // A payload that does not parse has no id: it cannot be deleted, and a fake
                        // empty record would be created over. Report only what the API actually sent.
                        if (shape.id === '') continue
                        records.push({ ...shape, zoneId })
                        if (records.length >= MAX_RECORDS) break
                    }
                    return records
                })
            })
        }

        /**
         * Filtered + paginated record listing (used by the Cloudflare app detail
         * table). Type is narrowed by the contract's enum, so no cast is needed.
         *
         * The page is walked explicitly (rather than through the SDK's async iterator) so each
         * response's `result_info.total_count` can be read: `total` is the provider's count, never
         * how many rows fit under the safety cap. The cap only bounds what this service collects.
         */
        listRecordsFiltered(
            account: DnsProviderAccountRef,
            zoneId: string,
            filter: RecordFilter
        ): ReturnType<
            CloudflareDnsProviderServiceShape['listRecordsFiltered']
        > {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                const client = yield* apps.buildClient(account.providerId)
                const page = filter.page ?? 1
                const pageSize = filter.pageSize ?? 50
                const filters = {
                    ...(filter.type ? { type: filter.type } : {}),
                    ...(filter.name ? { name: { exact: filter.name } } : {}),
                }

                const listed = yield* attempt(async () => {
                    const records: DnsProviderRecord[] = []
                    let providerTotal: number | null = null
                    for (
                        let current = 1;
                        records.length < MAX_RECORDS;
                        current += 1
                    ) {
                        const result = await client.dns.records.list({
                            zone_id: zoneId,
                            page: current,
                            per_page: RECORDS_PER_PAGE,
                            ...filters,
                        })
                        const info: DnsRecordsPageInfo = result.result_info
                        if (typeof info.total_count === 'number') {
                            providerTotal = info.total_count
                        }
                        // An empty page is the only reliable "there is nothing after this" signal:
                        // a full page may still be the last one.
                        if (result.result.length === 0) break
                        for (const rec of result.result) {
                            records.push({
                                ...toDnsRecordShape(rec),
                                zoneId,
                            })
                            if (records.length >= MAX_RECORDS) break
                        }
                        if (
                            providerTotal !== null &&
                            records.length >= providerTotal
                        ) {
                            break
                        }
                    }
                    return {
                        records,
                        total: providerTotal ?? records.length,
                    }
                })

                const start = (page - 1) * pageSize
                return {
                    records: listed.records.slice(start, start + pageSize),
                    total: listed.total,
                    page,
                    pageSize,
                }
            })
        }

        createRecord(
            account: DnsProviderAccountRef,
            input: CreateDnsRecordInput
        ): ReturnType<CloudflareDnsProviderServiceShape['createRecord']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                yield* requireDnsApp(apps, account.providerId)
                // The shared interface allows any DnsRecordType; the Cloudflare SDK
                // helper supports a narrower set — validate before building params.
                if (!isSupportedRecordType(input.type)) {
                    return yield* new FleetInvalid({
                        reason: `Unsupported DNS record type for Cloudflare: ${input.type}`,
                    })
                }
                const params = buildRecordCreateParams({
                    zoneId: input.zoneId,
                    type: input.type,
                    name: input.name,
                    content: input.content,
                    ttl: input.ttl,
                    proxied: input.proxied,
                    comment: input.comment,
                    tags: input.tags,
                })
                if (!params) {
                    return yield* new FleetInvalid({
                        reason: `Unsupported DNS record type: ${input.type}`,
                    })
                }
                const client = yield* apps.buildClient(account.providerId)
                const record = yield* attempt(() =>
                    client.dns.records.create(params)
                ).pipe(
                    // A name that already carries another record type is a conflict the person can
                    // act on, not an upstream failure: Cloudflare answers 400/409 with the reason.
                    Effect.catch((error: unknown) => {
                        const message =
                            error instanceof Error
                                ? error.message
                                : typeof error === 'object' &&
                                    error !== null &&
                                    'message' in error &&
                                    typeof error.message === 'string'
                                  ? (error as { message: string }).message
                                  : String(error)
                        const duplicate =
                            /already exists|8105[37]|record with the same/i.test(
                                message
                            )
                        return Effect.fail(
                            duplicate
                                ? new FleetConflict({
                                      reason: `A record with this name already exists in the zone, so ${input.type} ${input.name} cannot be added. Edit the existing record instead. Cloudflare said: ${message}`,
                                  })
                                : new FleetUpstreamFailed({
                                      reason: `Cloudflare refused the ${input.type} record for ${input.name}: ${message}`,
                                  })
                        )
                    })
                )
                const shape = toDnsRecordShape(record)
                // An unparsable/empty response means Cloudflare did not create what was asked for.
                if (shape.id === '')
                    return yield* Effect.fail(
                        new FleetUpstreamFailed({
                            reason: `Cloudflare did not return the created ${input.type} record for ${input.name}`,
                        })
                    )
                return {
                    ...shape,
                    zoneId: input.zoneId,
                } satisfies DnsProviderRecord
            })
        }

        /**
         * Edit a record in place. The stored record is read first: its own type decides whether the
         * edit is allowed (only `A`/`AAAA`/`CNAME`/`TXT`), and the submitted type must equal it —
         * an edit can never turn an MX/SRV/CAA into an A record. No delete-then-create: a rejected
         * update leaves the record exactly as it was.
         */
        updateRecord(
            account: DnsProviderAccountRef,
            input: UpdateDnsRecordInput
        ): ReturnType<CloudflareDnsProviderServiceShape['updateRecord']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                yield* requireDnsApp(apps, account.providerId)
                const client = yield* apps.buildClient(account.providerId)
                const existing = yield* attempt(() =>
                    client.dns.records.get(input.recordId, {
                        zone_id: input.zoneId,
                    })
                )
                if (!isSupportedRecordType(input.type)) {
                    return yield* new FleetInvalid({
                        reason: 'Only A, AAAA, CNAME and TXT records can be edited here.',
                    })
                }
                if (!isSupportedRecordType(existing.type)) {
                    return yield* new FleetInvalid({
                        reason: `${existing.type} records cannot be edited here — edit them at the zone's DNS host.`,
                    })
                }
                if (existing.type !== input.type) {
                    return yield* new FleetInvalid({
                        reason: `This is a ${existing.type} record: an edit cannot change its type.`,
                    })
                }
                const params = buildRecordUpdateParams({
                    zoneId: input.zoneId,
                    type: input.type,
                    name: input.name,
                    content: input.content,
                    ttl: input.ttl,
                    proxied: input.proxied,
                })
                if (!params) {
                    return yield* new FleetInvalid({
                        reason: `Unsupported DNS record type: ${input.type}`,
                    })
                }
                const record = yield* attempt(() =>
                    client.dns.records.update(input.recordId, params)
                )
                return {
                    ...toDnsRecordShape(record),
                    zoneId: input.zoneId,
                } satisfies DnsProviderRecord
            })
        }

        /**
         * Delete a DNS record by id within a zone (used by preview cleanup).
         */
        deleteRecord(
            account: DnsProviderAccountRef,
            zoneId: string,
            recordId: string
        ): ReturnType<CloudflareDnsProviderServiceShape['deleteRecord']> {
            return Effect.gen(function* () {
                const apps = yield* CloudflareAppService
                yield* requireDnsApp(apps, account.providerId)
                const client = yield* apps.buildClient(account.providerId)
                yield* attempt(() =>
                    client.dns.records.delete(recordId, { zone_id: zoneId })
                )
            })
        }
    }
}
