/**
 * Cloudflare App Service — the "app" model for a Cloudflare DNS provider.
 *
 * A provider "app" is one `dns_providers` row (token-backed). This service
 * owns:
 *   - CRUD of provider apps (create verifies the token at runtime).
 *   - LIVE runtime state (token validity, account id) with a short in-memory
 *     TTL — the DB `state` column is only a display cache, never the source
 *     of truth.
 *   - Feature flags (dnsManagement / tunnelManagement) that other modules
 *     gate on.
 *
 * Tunnel + zone/record operations live in CloudflareTunnelService and
 * CloudflareDnsProviderService respectively.
 *
 * A use case fails with `FleetNotFound`, `FleetInvalid` or `FleetConflict` of its own, or with
 * whatever the database or the Cloudflare SDK raised (kept as thrown, see `attempt`).
 */
import { Cloudflare } from 'cloudflare'
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { RequirementsOf } from '@n0safe-labs/effect-core'
import { AppError } from '@n0safe-labs/errors'

import { attempt, attemptSync } from '@deployer/shared/core/utils/effects'

import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'
import { EdgeProviders } from '@/core/ports/edge-providers.port'
import {
    IngressLanes,
    type IngressLanesShape,
} from '@/core/ports/ingress-lanes.port'

import {
    dnsProviderCapability,
    missingCredentialFields,
    supportedDnsProviderTypes,
    type DnsProviderCredentialFields,
} from '../../../../../../shared/dns/dns-provider-capabilities'
import {
    verifyCloudflareToken,
    verifyRoute53Credentials,
} from '../../../../../../shared/dns/dns-provider-credential-validation'
import {
    DnsProvidersStore,
    type DnsProvidersStoreShape,
} from '../../../../../../shared/dns/repositories/dns-providers.repository'
import { toCloudflareErrorMessage } from '../cloudflare.helpers'

type DnsProviderRow =
    typeof import('@deployer/schema/global').dnsProviders.$inferSelect
export type DnsProviderRuntimeState =
    import('@deployer/schema/global').DnsProviderRuntimeState
export type DnsProviderFeatures =
    import('@deployer/schema/global').DnsProviderFeatures

const cloudflareCredentialsSchema = z.object({
    apiToken: z.string().min(1),
    accountEmail: z.string().optional(),
})
export type CloudflareCredentials = z.infer<typeof cloudflareCredentialsSchema>

const featuresSchema = z.object({
    dnsManagement: z.boolean().default(true),
    tunnelManagement: z.boolean().default(false),
})

export type DnsProviderAppView = {
    id: string
    name: string
    providerType: string
    isActive: boolean
    features: DnsProviderFeatures
    state: DnsProviderRuntimeState | null
    createdAt: string
    updatedAt: string
}

const STATE_TTL_MS = 15_000

/** In-memory TTL cache of the last live state check (never authoritative). */
type StateCache = Map<string, { at: number; state: DnsProviderRuntimeState }>

/**
 * What an app-service method reads from the Effect context: the row store (with the database pool it
 * borrows) and the two platform services the delete guard consults about the public edge.
 */
type AppRequirements =
    | DnsProvidersStore
    | RequirementsOf<DnsProvidersStoreShape>
    | IngressLanes
    // The lanes read the replicated cluster settings, so that tag is part of what a caller must provide.
    | RequirementsOf<IngressLanesShape>
    | EdgeProviders

function parseCredentials(raw: string): CloudflareCredentials | null {
    try {
        const parsed = cloudflareCredentialsSchema.safeParse(JSON.parse(raw))
        return parsed.success ? parsed.data : null
    } catch {
        return null
    }
}

function parseJsonRecord(raw: string): Record<string, unknown> {
    try {
        const parsed: unknown = JSON.parse(raw)
        return typeof parsed === 'object' &&
            parsed !== null &&
            !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {}
    } catch {
        return {}
    }
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

function toView(row: DnsProviderRow): DnsProviderAppView {
    const features = featuresSchema.parse(row.features)
    return {
        id: row.id,
        name: row.name,
        providerType: row.providerType,
        isActive: row.isActive,
        features,
        state: row.state,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The last live-state check per provider, kept across calls: one value for the process, which is
 * what providing this service as a module constant gave it before.
 */
const STATE_CACHE: StateCache = new Map()

// ─── Credentials & client ────────────────────────────────────────────────────

/** The stored credentials of a provider that is active and holds a token. */
const credentialOf = Effect.fn('CloudflareAppService.getCredentials')(
    function* (store: DnsProvidersStoreShape, providerId: string) {
        const row = yield* store.findById(providerId)
        if (!row)
            return yield* new FleetNotFound({
                reason: `DNS provider not found: ${providerId}`,
            })
        // A row of another provider type must never be read with this adapter: the stored token belongs
        // to someone else's API, and sending it to Cloudflare is how a cross-provider row leaks a secret.
        if (row.providerType !== 'cloudflare')
            return yield* new FleetInvalid({
                reason: `DNS provider '${providerId}' is a ${row.providerType} account, not a Cloudflare one`,
            })
        if (!row.isActive)
            return yield* new FleetInvalid({
                reason: `DNS provider is inactive: ${providerId}`,
            })
        const credentials = parseCredentials(row.credentials)
        if (!credentials)
            return yield* new FleetInvalid({
                reason: `DNS provider has no valid API token: ${providerId}`,
            })
        return credentials
    }
)

/** A Cloudflare client built from those credentials. */
const clientOf = Effect.fn('CloudflareAppService.buildClient')(function* (
    store: DnsProvidersStoreShape,
    providerId: string
) {
    const credentials = yield* credentialOf(store, providerId)
    return new Cloudflare({ apiToken: credentials.apiToken })
})

/** The account the token belongs to: the first account it lists, else its first zone's account. */
const resolveAccountId = (client: Cloudflare): Effect.Effect<string | null> => {
    const fromAccounts = attempt(() =>
        client.accounts.list({ per_page: 1 })
    ).pipe(
        Effect.map((page) => page.result[0]?.id ?? null),
        Effect.orElseSucceed(() => null)
    )
    const fromZones = attempt(() => client.zones.list({ per_page: 1 })).pipe(
        Effect.map((page) => page.result[0]?.account.id ?? null),
        Effect.orElseSucceed(() => null)
    )
    return Effect.flatMap(fromAccounts, (id) =>
        id ? Effect.succeed(id) : fromZones
    )
}

/** Remember the account the token belongs to, so tunnel calls don't re-resolve it every time. */
const persistAccountId = Effect.fn('CloudflareAppService.updateConfig')(
    function* (
        store: DnsProvidersStoreShape,
        providerId: string,
        config: { accountId?: string | null }
    ) {
        const row = yield* store.findById(providerId)
        yield* store.updateById(providerId, {
            config: { ...row?.config, ...config },
        })
    }
)

/** The Cloudflare account id for a provider, resolved once and then persisted on the row. */
const accountIdOf = Effect.fn('CloudflareAppService.getOrResolveAccountId')(
    function* (store: DnsProvidersStoreShape, providerId: string) {
        const row = yield* store.findById(providerId)
        const stored = row?.config.accountId
        if (stored) return stored

        const client = yield* clientOf(store, providerId)
        const accountId = yield* resolveAccountId(client)
        if (!accountId) {
            return yield* new FleetInvalid({
                reason: `Could not resolve a Cloudflare account for this token. Grant "Account:Read" or "Zone:Read" permission to the API token.`,
            })
        }
        yield* persistAccountId(store, providerId, { accountId })
        return accountId
    }
)

// ─── Runtime state ───────────────────────────────────────────────────────

/**
 * Live runtime state of a provider app, checked against Cloudflare.
 *
 * A failure is an error STATE (`status: 'error'`), never a failure: the dashboards must show a broken
 * provider, not a broken page.
 */
const checkStateLive = (store: DnsProvidersStoreShape, providerId: string) =>
    Effect.gen(function* () {
        const client = yield* clientOf(store, providerId)
        const verify = yield* attempt(() => client.user.tokens.verify())
        const accountId = yield* resolveAccountId(client)
        const checkedAt = new Date().toISOString()
        if (verify.status !== 'active') {
            return {
                status: 'error',
                checkedAt,
                accountId,
                tokenValid: false,
                error: `Token status is "${verify.status}"`,
            } satisfies DnsProviderRuntimeState
        }
        return {
            status: 'ok',
            checkedAt,
            accountId,
            tokenValid: true,
            error: null,
        } satisfies DnsProviderRuntimeState
    }).pipe(
        Effect.catch((err) =>
            Effect.succeed({
                status: 'error',
                checkedAt: new Date().toISOString(),
                accountId: null,
                tokenValid: false,
                error: toCloudflareErrorMessage(err),
            } satisfies DnsProviderRuntimeState)
        )
    )

/**
 * Live runtime state of a provider app. TTL-cached in memory (15s) so dashboards don't hammer the
 * Cloudflare API; `force` skips the cache.
 */
const liveStateOf = (
    store: DnsProvidersStoreShape,
    providerId: string,
    force = false,
    fetchImpl: typeof fetch = fetch
) =>
    Effect.gen(function* () {
        const cached = STATE_CACHE.get(providerId)
        if (!force && cached && Date.now() - cached.at < STATE_TTL_MS) {
            return cached.state
        }
        const row = yield* store.findById(providerId)
        if (row === null) {
            const state = yield* checkStateLive(store, providerId)
            STATE_CACHE.set(providerId, { at: Date.now(), state })
            yield* store.updateById(providerId, { state }).pipe(Effect.ignore)
            return state
        }
        if (row.providerType !== 'cloudflare') {
            const capability = dnsProviderCapability(row.providerType)
            if (!capability) {
                return {
                    status: 'error',
                    checkedAt: new Date().toISOString(),
                    accountId: row.config.accountId ?? null,
                    tokenValid: false,
                    error: `DNS provider type '${row.providerType}' has no credential capability`,
                } satisfies DnsProviderRuntimeState
            }
            if (!row.isActive) {
                return {
                    status: 'error',
                    checkedAt: new Date().toISOString(),
                    accountId: row.config.accountId ?? null,
                    tokenValid: false,
                    error: 'Provider app is inactive',
                } satisfies DnsProviderRuntimeState
            }
            const stored = parseJsonRecord(row.credentials)
            const missing = missingCredentialFields(capability, stored)
            if (missing.length > 0) {
                return {
                    status: 'error',
                    checkedAt: new Date().toISOString(),
                    accountId: row.config.accountId ?? null,
                    tokenValid: false,
                    error: `DNS provider is missing credentials: ${missing.join(', ')}`,
                } satisfies DnsProviderRuntimeState
            }
            const config = row.config as {
                region?: string | null
                endpoint?: string | null
                hostedZoneId?: string | null
            }
            const checked = yield* verifyRoute53Credentials(
                {
                    accessKeyId:
                        typeof stored.accessKeyId === 'string'
                            ? stored.accessKeyId
                            : '',
                    secretAccessKey:
                        typeof stored.secretAccessKey === 'string'
                            ? stored.secretAccessKey
                            : '',
                    sessionToken:
                        typeof stored.sessionToken === 'string'
                            ? stored.sessionToken
                            : null,
                    region: config.region ?? null,
                    endpoint: config.endpoint ?? null,
                },
                fetchImpl
            ).pipe(
                Effect.as({ ok: true as const, error: null as string | null }),
                Effect.catch((error) =>
                    Effect.succeed({
                        ok: false as const,
                        error: describe(error),
                    })
                )
            )
            const state: DnsProviderRuntimeState = checked.ok
                ? {
                      status: 'ok',
                      checkedAt: new Date().toISOString(),
                      accountId:
                          config.hostedZoneId ?? row.config.accountId ?? null,
                      tokenValid: true,
                      error: null,
                  }
                : {
                      status: 'error',
                      checkedAt: new Date().toISOString(),
                      accountId:
                          config.hostedZoneId ?? row.config.accountId ?? null,
                      tokenValid: false,
                      error: checked.error,
                  }
            STATE_CACHE.set(providerId, { at: Date.now(), state })
            yield* store.updateById(providerId, { state }).pipe(Effect.ignore)
            return state
        }
        const state = yield* checkStateLive(store, providerId)
        STATE_CACHE.set(providerId, { at: Date.now(), state })
        // Persist as display cache only (never authoritative); a failed cache write is non-fatal.
        yield* store.updateById(providerId, { state }).pipe(Effect.ignore)
        return state
    })

/**
 * Every app, with its live state — fetched in parallel, each state TTL-cached. Shared by `listApps`
 * and `listTunnelCapableApps` so the two cannot drift.
 */
const viewsWithState = (
    store: DnsProvidersStoreShape,
    providerType?: string,
    fetchImpl: typeof fetch = fetch
) =>
    Effect.gen(function* () {
        const rows = yield* store.list(providerType)
        return yield* Effect.forEach(
            rows.map(toView),
            (view) =>
                liveStateOf(store, view.id, false, fetchImpl).pipe(
                    Effect.map((state): DnsProviderAppView => ({
                        ...view,
                        state,
                    }))
                ),
            { concurrency: 'unbounded' }
        )
    })

/**
 * The app model of a DNS provider: CRUD of provider rows, their live runtime state, and the feature
 * flags the tunnel and DNS surfaces gate on.
 *
 * Every method yields its collaborators when it runs — the row store, and the two platform services the
 * delete guard consults — so the service is a constant and the 15 s state cache is one value for the
 * process.
 */
export type CloudflareAppServiceShape = {
    readonly getAppView: (
        providerId: string
    ) => Effect.Effect<DnsProviderAppView | null, unknown, AppRequirements>
    readonly listApps: (
        providerType?: string
    ) => Effect.Effect<DnsProviderAppView[], unknown, AppRequirements>
    readonly createApp: (input: {
        name: string
        providerType: string
        apiToken?: string
        accountEmail?: string
        accessKeyId?: string
        secretAccessKey?: string
        sessionToken?: string
        region?: string
        endpoint?: string
        hostedZoneId?: string
        features?: Partial<DnsProviderFeatures>
    }) => Effect.Effect<DnsProviderAppView, unknown, AppRequirements>
    readonly updateApp: (
        providerId: string,
        input: {
            name?: string
            isActive?: boolean
            features?: Partial<DnsProviderFeatures>
        }
    ) => Effect.Effect<DnsProviderAppView, unknown, AppRequirements>
    readonly deleteApp: (
        providerId: string
    ) => Effect.Effect<boolean, unknown, AppRequirements>
    readonly replaceToken: (
        providerId: string,
        input: DnsProviderCredentialFields | string
    ) => Effect.Effect<DnsProviderAppView, unknown, AppRequirements>
    readonly getCredentials: (
        providerId: string
    ) => Effect.Effect<CloudflareCredentials, unknown, AppRequirements>
    readonly buildClient: (
        providerId: string
    ) => Effect.Effect<Cloudflare, unknown, AppRequirements>
    readonly getOrResolveAccountId: (
        providerId: string
    ) => Effect.Effect<string, unknown, AppRequirements>
    readonly getLiveState: (
        providerId: string,
        force?: boolean
    ) => Effect.Effect<DnsProviderRuntimeState, unknown, AppRequirements>
    readonly listTunnelCapableApps: () => Effect.Effect<
        DnsProviderAppView[],
        unknown,
        AppRequirements
    >
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class CloudflareAppService extends Context.Service<
    CloudflareAppService,
    CloudflareAppServiceShape
>()('fleet/CloudflareAppService') {
    static readonly live = class CloudflareAppServiceImpl implements CloudflareAppServiceShape {
        constructor(private readonly fetchImpl: typeof fetch = fetch) {}

        getAppView(
            providerId: string
        ): ReturnType<CloudflareAppServiceShape['getAppView']> {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                const store = yield* DnsProvidersStore
                const row = yield* store.findById(providerId)
                if (!row) return null
                const state = yield* liveStateOf(
                    store,
                    providerId,
                    false,
                    fetchImpl
                )
                return { ...toView(row), state } satisfies DnsProviderAppView
            })
        }

        listApps(
            providerType?: string
        ): ReturnType<CloudflareAppServiceShape['listApps']> {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                return yield* viewsWithState(
                    yield* DnsProvidersStore,
                    providerType,
                    fetchImpl
                )
            })
        }

        createApp(input: {
            name: string
            providerType: string
            apiToken?: string
            accountEmail?: string
            accessKeyId?: string
            secretAccessKey?: string
            sessionToken?: string
            region?: string
            endpoint?: string
            hostedZoneId?: string
            features?: Partial<DnsProviderFeatures>
        }): ReturnType<CloudflareAppServiceShape['createApp']> {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                const store = yield* DnsProvidersStore
                const providerType = input.providerType.trim().toLowerCase()
                const capability = dnsProviderCapability(providerType)
                if (!capability) {
                    return yield* new FleetInvalid({
                        reason: `DNS provider '${input.providerType}' has no credential capability. Supported provider types: ${supportedDnsProviderTypes().join(', ')}`,
                    })
                }
                const missing = missingCredentialFields(capability, input)
                if (missing.length > 0) {
                    return yield* new FleetInvalid({
                        reason: `${capability.providerType} needs credentials: missing ${missing.join(', ')}`,
                    })
                }
                if (capability.validation === 'live-token') {
                    yield* verifyCloudflareToken(input.apiToken ?? '')
                } else if (capability.validation === 'live-hosted-zones') {
                    yield* verifyRoute53Credentials(
                        {
                            accessKeyId: input.accessKeyId ?? '',
                            secretAccessKey: input.secretAccessKey ?? '',
                            sessionToken: input.sessionToken ?? null,
                            region: input.region ?? null,
                            endpoint: input.endpoint ?? null,
                        },
                        fetchImpl
                    )
                }

                const credentials = JSON.stringify(
                    capability.providerType === 'cloudflare'
                        ? {
                              apiToken: input.apiToken,
                              ...(input.accountEmail
                                  ? { accountEmail: input.accountEmail }
                                  : {}),
                          }
                        : {
                              accessKeyId: input.accessKeyId,
                              secretAccessKey: input.secretAccessKey,
                              ...(input.sessionToken
                                  ? { sessionToken: input.sessionToken }
                                  : {}),
                          }
                )
                const features = featuresSchema.parse({
                    dnsManagement: true,
                    tunnelManagement: false,
                    ...input.features,
                })

                const row = yield* store.create({
                    providerType: capability.providerType,
                    name: input.name,
                    isActive: true,
                    credentials,
                    config: {
                        accountId: null,
                        ...(input.region ? { region: input.region } : {}),
                        ...(input.endpoint ? { endpoint: input.endpoint } : {}),
                        ...(input.hostedZoneId
                            ? { hostedZoneId: input.hostedZoneId }
                            : {}),
                    },
                    features,
                    state: null,
                })
                if (!row)
                    return yield* Effect.fail(
                        new AppError(
                            'Failed to create DNS provider',
                            'INTERNAL_ERROR'
                        )
                    )
                yield* Effect.logInfo(
                    `DNS provider "${input.name}" created (${capability.providerType})`
                )

                const state = yield* liveStateOf(store, row.id, true, fetchImpl)
                return { ...toView(row), state } satisfies DnsProviderAppView
            })
        }

        updateApp(
            providerId: string,
            input: {
                name?: string
                isActive?: boolean
                features?: Partial<DnsProviderFeatures>
            }
        ): ReturnType<CloudflareAppServiceShape['updateApp']> {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                const store = yield* DnsProvidersStore
                const existing = yield* store.findById(providerId)
                if (!existing)
                    return yield* new FleetNotFound({
                        reason: `DNS provider not found: ${providerId}`,
                    })

                const features = input.features
                    ? featuresSchema.parse({
                          ...existing.features,
                          ...input.features,
                      })
                    : undefined

                const row = yield* store.updateById(providerId, {
                    ...(input.name !== undefined ? { name: input.name } : {}),
                    ...(input.isActive !== undefined
                        ? { isActive: input.isActive }
                        : {}),
                    ...(features ? { features } : {}),
                })
                if (!row)
                    return yield* new FleetNotFound({
                        reason: `DNS provider not found: ${providerId}`,
                    })
                STATE_CACHE.delete(providerId)
                const state = yield* liveStateOf(
                    store,
                    providerId,
                    true,
                    fetchImpl
                )
                return { ...toView(row), state } satisfies DnsProviderAppView
            })
        }

        /**
         * Swap the stored token for a new one, in place.
         *
         * The new token is verified against Cloudflare BEFORE the row is written, and the write is a
         * single update: a rejected token leaves the old, possibly working, credential untouched.
         * When the edge runs on this account that is the difference between "rotated" and "the stack
         * has no DNS credentials".
         */
        replaceToken(
            providerId: string,
            input: DnsProviderCredentialFields | string
        ): ReturnType<CloudflareAppServiceShape['replaceToken']> {
            const supplied: DnsProviderCredentialFields =
                typeof input === 'string' ? { apiToken: input } : input
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                const store = yield* DnsProvidersStore
                const existing = yield* store.findById(providerId)
                if (!existing)
                    return yield* new FleetNotFound({
                        reason: `DNS provider not found: ${providerId}`,
                    })
                const providerType = existing.providerType.toLowerCase()
                const capability = dnsProviderCapability(providerType)
                if (!capability) {
                    return yield* new FleetInvalid({
                        reason: `DNS provider '${providerId}' has type '${existing.providerType}', which has no credential capability`,
                    })
                }
                const previous = parseJsonRecord(existing.credentials)
                const config = existing.config

                if (capability.validation === 'live-token') {
                    const apiToken = supplied.apiToken
                    if (apiToken === undefined || apiToken.trim() === '') {
                        return yield* new FleetInvalid({
                            reason: 'Cloudflare needs a new API token',
                        })
                    }
                    yield* verifyCloudflareToken(apiToken)
                    const client = new Cloudflare({ apiToken })
                    const accountId = yield* resolveAccountId(client)
                    const accountEmail =
                        supplied.accountEmail ??
                        (typeof previous.accountEmail === 'string'
                            ? previous.accountEmail
                            : undefined)
                    const row = yield* store.updateById(providerId, {
                        credentials: JSON.stringify({
                            apiToken,
                            ...(accountEmail ? { accountEmail } : {}),
                        }),
                        config: { ...existing.config, accountId },
                    })
                    if (!row)
                        return yield* new FleetNotFound({
                            reason: `DNS provider not found: ${providerId}`,
                        })
                    STATE_CACHE.delete(providerId)
                    yield* Effect.logInfo(
                        `DNS provider ${providerId} token replaced`
                    )
                    const state = yield* liveStateOf(
                        store,
                        providerId,
                        true,
                        fetchImpl
                    )
                    return {
                        ...toView(row),
                        state,
                    } satisfies DnsProviderAppView
                }

                if (capability.validation === 'live-hosted-zones') {
                    const nextCredentials = {
                        accessKeyId: supplied.accessKeyId,
                        secretAccessKey: supplied.secretAccessKey,
                        ...(supplied.sessionToken
                            ? { sessionToken: supplied.sessionToken }
                            : {}),
                    }
                    const missing = missingCredentialFields(
                        capability,
                        nextCredentials
                    )
                    if (missing.length > 0) {
                        return yield* new FleetInvalid({
                            reason: `Route 53 needs new credentials: missing ${missing.join(', ')}`,
                        })
                    }
                    const nextConfig = {
                        ...config,
                        ...(supplied.region === undefined
                            ? {}
                            : { region: supplied.region }),
                        ...(supplied.endpoint === undefined
                            ? {}
                            : { endpoint: supplied.endpoint }),
                        ...(supplied.hostedZoneId === undefined
                            ? {}
                            : { hostedZoneId: supplied.hostedZoneId }),
                    }
                    yield* verifyRoute53Credentials(
                        {
                            accessKeyId: nextCredentials.accessKeyId ?? '',
                            secretAccessKey:
                                nextCredentials.secretAccessKey ?? '',
                            sessionToken: nextCredentials.sessionToken ?? null,
                            region: nextConfig.region ?? null,
                            endpoint: nextConfig.endpoint ?? null,
                        },
                        fetchImpl
                    )
                    const row = yield* store.updateById(providerId, {
                        credentials: JSON.stringify(nextCredentials),
                        config: nextConfig,
                    })
                    if (!row)
                        return yield* new FleetNotFound({
                            reason: `DNS provider not found: ${providerId}`,
                        })
                    STATE_CACHE.delete(providerId)
                    yield* Effect.logInfo(
                        `DNS provider ${providerId} credentials replaced`
                    )
                    const state = yield* liveStateOf(
                        store,
                        providerId,
                        true,
                        fetchImpl
                    )
                    return {
                        ...toView(row),
                        state,
                    } satisfies DnsProviderAppView
                }

                return yield* new FleetInvalid({
                    reason: `DNS provider type '${capability.providerType}' has no authorable credential capability`,
                })
            })
        }

        deleteApp(
            providerId: string
        ): ReturnType<CloudflareAppServiceShape['deleteApp']> {
            return Effect.gen(function* () {
                const store = yield* DnsProvidersStore
                const lanes = yield* IngressLanes
                const edges = yield* EdgeProviders
                // Guard: an account the public edge runs on (a tunnel's account) cannot be
                // deleted while in use — the edge would keep a credential whose account is
                // gone and fail with no obvious cause. Generic: the registry knows which
                // lane options are DNS accounts, whatever the edge provider.
                const current = yield* lanes.getLanes()
                const inUse = yield* attemptSync(() =>
                    edges.accountsInUse(current)
                )
                if (inUse.includes(providerId)) {
                    return yield* new FleetConflict({
                        reason: "Cannot delete: the stack's public edge runs on this account. Switch or tear down the public edge in Network → Ingress first.",
                    })
                }
                yield* store.deleteById(providerId)
                STATE_CACHE.delete(providerId)
                yield* Effect.logInfo(`DNS provider ${providerId} deleted`)
                return true
            })
        }

        getCredentials(
            providerId: string
        ): ReturnType<CloudflareAppServiceShape['getCredentials']> {
            return Effect.gen(function* () {
                return yield* credentialOf(yield* DnsProvidersStore, providerId)
            })
        }

        buildClient(
            providerId: string
        ): ReturnType<CloudflareAppServiceShape['buildClient']> {
            return Effect.gen(function* () {
                return yield* clientOf(yield* DnsProvidersStore, providerId)
            })
        }

        getOrResolveAccountId(
            providerId: string
        ): ReturnType<CloudflareAppServiceShape['getOrResolveAccountId']> {
            return Effect.gen(function* () {
                return yield* accountIdOf(yield* DnsProvidersStore, providerId)
            })
        }

        getLiveState(
            providerId: string,
            force = false
        ): ReturnType<CloudflareAppServiceShape['getLiveState']> {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                return yield* liveStateOf(
                    yield* DnsProvidersStore,
                    providerId,
                    force,
                    fetchImpl
                )
            })
        }

        /**
         * Apps that can back a node tunnel: active, tunnelManagement enabled and
         * runtime state healthy.
         */
        listTunnelCapableApps(): ReturnType<
            CloudflareAppServiceShape['listTunnelCapableApps']
        > {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                const views = yield* viewsWithState(
                    yield* DnsProvidersStore,
                    'cloudflare',
                    fetchImpl
                )
                return views.filter(
                    (v) =>
                        v.isActive &&
                        v.features.tunnelManagement &&
                        v.state?.status === 'ok'
                )
            })
        }
    }
}
