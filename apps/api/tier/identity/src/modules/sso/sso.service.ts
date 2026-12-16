import { randomBytes } from 'node:crypto'
import { resolveTxt } from 'node:dns/promises'

import { Context, Effect } from 'effect'

import {
    CurrentActor,
    type Ambient,
    fromAbortable,
} from '@n0safe-labs/effect-core'

import { platformRoleRank } from '@deployer/auth/authz'
import {
    defaultSamlSpEntityId,
    normalizeSamlCertificatePem,
    openSsoSecret,
    sealSsoSecret,
    type SsoProviderConfig,
    type SsoProviderKind,
} from '@deployer/auth/server'
import type {
    SsoDomainVerificationView,
    SsoProbeResult,
    SsoProviderView,
    SsoReloadResultView,
    SsoRuntimeStateView,
    SsoRuntimeStatusView,
} from '@deployer/identity-contracts'
import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'

import {
    assertSafeSsoEndpoints,
    probeSamlMetadata,
    probeSsoDiscovery,
} from './sso.discovery'
import {
    SsoDiscoveryFailed,
    SsoDnsUnavailable,
    SsoDomainVerificationFailed,
    SsoDomainVerificationNotFound,
    SsoForbidden,
    SsoInvalid,
    SsoNotFound,
    SsoSamlConfigInvalid,
    type SsoFailure,
} from './sso.errors'
import {
    SsoRepository,
    type SsoDomainVerificationRecord,
    type SsoProviderRecord,
    type SsoRuntimeStateRecord,
    type UpdateSsoProviderInput,
} from './sso.repository'
import {
    deriveSsoRuntimeStatus,
    type SsoRuntimeStatusDerived,
} from './sso.runtime'

/**
 * Compatibility no-op kept for callers that used to record the boot timestamp.
 *
 * Pending state is now persisted in `sso_provider_runtime_state` and derived from the catalogue revision, never from
 * a process-local clock.
 */
export function markSsoProvidersLoaded(_at: Date = new Date()): void {
    // Compatibility no-op: boot state is persisted and derived from the catalogue revision.
}

/** The platform secret that seals provider credentials. It is set by the auth module on boot. */
function platformSecret(): string {
    const secret = process.env.AUTH_SECRET ?? process.env.BETTER_AUTH_SECRET
    if (secret === undefined || secret === '') {
        throw new SsoInvalid({
            reason: 'the node platform secret is not available; restart the auth module',
        })
    }
    return secret
}

/** The typed-failure form for request handlers: a missing secret is a refusal, never a defect. */
function platformSecretEffect(): Effect.Effect<string, SsoInvalid> {
    return Effect.sync(platformSecret).pipe(
        Effect.catchCause(() =>
            Effect.fail(
                new SsoInvalid({
                    reason: 'the node platform secret is not available; restart the auth module',
                })
            )
        )
    )
}

const EMAIL_DOMAIN_RE =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function isValidSsoEmailDomain(value: string): boolean {
    return EMAIL_DOMAIN_RE.test(value)
}

/** Legacy normalizer kept for callers/tests that predate strict domain validation. */
export function normalizeDomains(domains: readonly string[]): string[] {
    return [
        ...new Set(
            domains
                .map((domain) => domain.trim().toLowerCase().replace(/^@/, ''))
                .filter((domain) => domain.length > 0)
        ),
    ]
}

/**
 * Strict domain normalizer: rejects malformed hostnames, whitespace, scheme/path characters, uppercase labels and
 * duplicates instead of silently rewriting them.
 */
function normalizeDomainsStrict(
    domains: readonly string[]
): Effect.Effect<string[], SsoInvalid> {
    return Effect.gen(function* () {
        const normalized: string[] = []
        const seen = new Set<string>()
        for (const raw of domains) {
            const trimmed = raw.trim()
            if (trimmed !== raw) {
                return yield* Effect.fail(
                    new SsoInvalid({
                        reason: `email domain "${raw}" must not contain leading or trailing spaces`,
                    })
                )
            }
            if (trimmed !== trimmed.toLowerCase()) {
                return yield* Effect.fail(
                    new SsoInvalid({
                        reason: `email domain "${raw}" must use lowercase labels`,
                    })
                )
            }
            if (!isValidSsoEmailDomain(trimmed)) {
                return yield* Effect.fail(
                    new SsoInvalid({
                        reason: `"${raw}" is not a valid email domain (use a bare hostname such as acme.com)`,
                    })
                )
            }
            if (seen.has(trimmed)) {
                return yield* Effect.fail(
                    new SsoInvalid({
                        reason: `email domain "${trimmed}" is duplicated`,
                    })
                )
            }
            seen.add(trimmed)
            normalized.push(trimmed)
        }
        return normalized
    })
}

function normalizeDomainStrict(raw: string): Effect.Effect<string, SsoInvalid> {
    return normalizeDomainsStrict([raw]).pipe(
        Effect.flatMap((domains) => {
            const domain = domains[0]
            return domain === undefined
                ? Effect.fail(
                      new SsoInvalid({
                          reason: `"${raw}" is not a valid email domain`,
                      })
                  )
                : Effect.succeed(domain)
        })
    )
}

/**
 * The public Better Auth base URL derived from deployment env, never from a request header.
 *
 * Returns null when no usable public API URL is configured; the provider view then reports null SP endpoints instead
 * of inventing a host.
 */
export function resolvePublicAuthBaseUrl(): string | null {
    const raw = (
        process.env.NEXT_PUBLIC_API_URL ??
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime public origin fallback, not a build input
        process.env.BASE_URL ??
        ''
    ).trim()
    if (raw === '') return null
    let parsed: URL
    try {
        parsed = new URL(raw)
    } catch {
        return null
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    const trimmed = raw.replace(/\/+$/, '')
    return trimmed.endsWith('/api/auth') ? trimmed : `${trimmed}/api/auth`
}

export function ssoSamlUrlsFor(providerId: string): {
    readonly spMetadataUrl: string | null
    readonly acsUrl: string | null
} {
    const base = resolvePublicAuthBaseUrl()
    if (base === null) return { spMetadataUrl: null, acsUrl: null }
    const path = encodeURIComponent(providerId)
    return {
        spMetadataUrl: `${base}/sso/saml/${path}/metadata`,
        acsUrl: `${base}/sso/saml/${path}/acs`,
    }
}

/** The provider row as the admin screen reads it: no sealed secret, only whether one exists. */
export function toSsoProviderView(row: SsoProviderRecord): SsoProviderView {
    const saml = row.kind === 'saml'
    const urls = saml
        ? ssoSamlUrlsFor(row.providerId)
        : { spMetadataUrl: null, acsUrl: null }
    return {
        id: row.id,
        providerId: row.providerId,
        name: row.name,
        kind: row.kind,
        discoveryUrl: row.discoveryUrl,
        authorizationUrl: row.authorizationUrl,
        tokenUrl: row.tokenUrl,
        userInfoUrl: row.userInfoUrl,
        clientId: row.clientId,
        metadataUrl: row.metadataUrl,
        idpEntityId: row.idpEntityId,
        idpSsoUrl: row.idpSsoUrl,
        idpSloUrl: row.idpSloUrl,
        idpCertificatePem: row.idpCertificatePem,
        idpCertificates: [...row.idpCertificates],
        spEntityId: saml
            ? (row.spEntityId ?? defaultSamlSpEntityId(row.providerId))
            : row.spEntityId,
        spMetadataUrl: urls.spMetadataUrl,
        acsUrl: urls.acsUrl,
        nameIdFormat: row.nameIdFormat,
        attributeMapping: { ...row.attributeMapping },
        signRequests: row.signRequests,
        wantAssertionsSigned: row.wantAssertionsSigned,
        wantResponseSigned: row.wantResponseSigned,
        scopes: [...row.scopes],
        emailDomains: [...row.emailDomains],
        groupClaim: row.groupClaim,
        roleMappings: [...row.roleMappings],
        defaultRole: row.defaultRole,
        jitProvisioning: row.jitProvisioning,
        enabled: row.enabled,
        hasClientSecret:
            row.clientSecretSealed !== null &&
            row.clientSecretSealed.length > 0,
        hasSpPrivateKey:
            row.spPrivateKeySealed !== null &&
            row.spPrivateKeySealed.length > 0,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toDomainView(
    row: SsoDomainVerificationRecord
): SsoDomainVerificationView {
    return {
        id: row.id,
        domain: row.domain,
        providerId: row.providerId,
        verificationToken: row.verificationToken,
        recordName: row.recordName,
        status: row.status,
        attempts: row.attempts,
        lastError: row.lastError,
        lastCheckedAt: row.lastCheckedAt,
        verifiedAt: row.verifiedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRuntimeView(row: SsoRuntimeStateRecord): SsoRuntimeStateView {
    return {
        id: row.id,
        runtimeId: row.runtimeId,
        service: row.service,
        nodeId: row.nodeId,
        loadedRevision: row.loadedRevision,
        loadedProviderIds: [...row.loadedProviderIds],
        status: row.status,
        lastError: row.lastError,
        loadedAt: row.loadedAt,
        updatedAt: row.updatedAt,
    }
}

function toStatusView(derived: SsoRuntimeStatusDerived): SsoRuntimeStatusView {
    return {
        revision: derived.revision,
        loadedRevision: derived.loadedRevision,
        status: derived.status,
        restartRequired: derived.restartRequired,
        pendingProviderIds: [...derived.pendingProviderIds],
        runtimes: derived.runtimes.map(toRuntimeView),
        lastError: derived.lastError,
    }
}

/**
 * Load the enabled providers as the auth factory's static list.
 *
 * This is the ONE place a sealed secret is opened. It returns plaintext configs for `betterAuthFactory({ sso })` and
 * nothing else; a caller must not log or return it. Rows that cannot be opened are skipped with a name, not silently
 * dropped into a half-configured sign-in screen.
 */
export function loadSsoProviderConfigs(rows: readonly SsoProviderRecord[]): {
    readonly providers: SsoProviderConfig[]
    readonly skipped: readonly {
        readonly providerId: string
        readonly reason: string
    }[]
} {
    const providers: SsoProviderConfig[] = []
    const skipped: { providerId: string; reason: string }[] = []
    const base = resolvePublicAuthBaseUrl()
    for (const row of rows) {
        if (!row.enabled) continue
        try {
            if (row.kind === 'saml') {
                const certificates = [
                    row.idpCertificatePem,
                    ...row.idpCertificates,
                ].filter(
                    (value): value is string =>
                        value !== null && value.trim() !== ''
                )
                const spEntityId =
                    row.spEntityId ?? defaultSamlSpEntityId(row.providerId)
                const acsUrl =
                    base === null
                        ? undefined
                        : `${base}/sso/saml/${encodeURIComponent(row.providerId)}/acs`
                providers.push({
                    providerId: row.providerId,
                    name: row.name,
                    kind: 'saml',
                    ...(row.metadataUrl === null
                        ? {}
                        : { metadataUrl: row.metadataUrl }),
                    ...(row.idpEntityId === null
                        ? {}
                        : { idpEntityId: row.idpEntityId }),
                    ...(row.idpSsoUrl === null
                        ? {}
                        : { idpSsoUrl: row.idpSsoUrl }),
                    ...(row.idpSloUrl === null
                        ? {}
                        : { idpSloUrl: row.idpSloUrl }),
                    ...(row.idpCertificatePem === null
                        ? {}
                        : { idpCertificatePem: row.idpCertificatePem }),
                    idpCertificates: certificates,
                    spEntityId,
                    ...(acsUrl === undefined ? {} : { acsUrl }),
                    nameIdFormat: row.nameIdFormat,
                    attributeMapping: { ...row.attributeMapping },
                    signRequests: row.signRequests,
                    ...(row.spPrivateKeySealed === null
                        ? {}
                        : {
                              spPrivateKey: openSsoSecret(
                                  platformSecret(),
                                  row.spPrivateKeySealed
                              ),
                          }),
                    wantAssertionsSigned: row.wantAssertionsSigned,
                    wantResponseSigned: row.wantResponseSigned,
                    scopes: row.scopes,
                    emailDomains: row.emailDomains,
                    groupClaim: row.groupClaim,
                    roleMappings: row.roleMappings,
                    ...(row.defaultRole === null
                        ? {}
                        : { defaultRole: row.defaultRole }),
                    jitProvisioning: row.jitProvisioning,
                })
            } else {
                if (row.clientId === null || row.clientSecretSealed === null) {
                    skipped.push({
                        providerId: row.providerId,
                        reason: 'OIDC/OAuth provider is missing its client id or sealed client secret',
                    })
                    continue
                }
                providers.push({
                    providerId: row.providerId,
                    name: row.name,
                    kind: row.kind,
                    ...(row.discoveryUrl === null
                        ? {}
                        : { discoveryUrl: row.discoveryUrl }),
                    ...(row.authorizationUrl === null
                        ? {}
                        : { authorizationUrl: row.authorizationUrl }),
                    ...(row.tokenUrl === null
                        ? {}
                        : { tokenUrl: row.tokenUrl }),
                    ...(row.userInfoUrl === null
                        ? {}
                        : { userInfoUrl: row.userInfoUrl }),
                    clientId: row.clientId,
                    clientSecret: openSsoSecret(
                        platformSecret(),
                        row.clientSecretSealed
                    ),
                    scopes: row.scopes,
                    emailDomains: row.emailDomains,
                    groupClaim: row.groupClaim,
                    roleMappings: row.roleMappings,
                    ...(row.defaultRole === null
                        ? {}
                        : { defaultRole: row.defaultRole }),
                    jitProvisioning: row.jitProvisioning,
                })
            }
        } catch (error) {
            skipped.push({
                providerId: row.providerId,
                reason:
                    error instanceof Error
                        ? error.message
                        : 'the sealed secret could not be opened',
            })
        }
    }
    return { providers, skipped }
}

export type SsoProbeInput = {
    readonly kind?: SsoProviderKind | undefined
    readonly discoveryUrl?: string | undefined
    readonly metadataUrl?: string | undefined
}

export type CreateSsoProviderCommand = {
    readonly providerId: string
    readonly name: string
    readonly kind: SsoProviderKind
    readonly discoveryUrl: string | null
    readonly authorizationUrl: string | null
    readonly tokenUrl: string | null
    readonly userInfoUrl: string | null
    readonly clientId: string | null
    readonly clientSecret?: string | undefined
    readonly metadataUrl: string | null
    readonly idpEntityId: string | null
    readonly idpSsoUrl: string | null
    readonly idpSloUrl: string | null
    readonly idpCertificatePem: string | null
    readonly idpCertificates: readonly string[]
    readonly spEntityId: string | null
    readonly nameIdFormat: string
    readonly attributeMapping: Readonly<Record<string, string>>
    readonly signRequests: boolean
    readonly spPrivateKey?: string | undefined
    readonly wantAssertionsSigned: boolean
    readonly wantResponseSigned: boolean
    readonly scopes: readonly string[]
    readonly emailDomains: readonly string[]
    readonly groupClaim: string
    readonly roleMappings: readonly {
        readonly value: string
        readonly role: string
    }[]
    readonly defaultRole: string | null
    readonly jitProvisioning: boolean
    readonly enabled: boolean
}

export type UpdateSsoProviderCommand = Omit<
    UpdateSsoProviderInput,
    'clientSecretSealed' | 'spPrivateKeySealed'
> & {
    readonly clientSecret?: string | undefined
    readonly spPrivateKey?: string | undefined
}

export type SsoRuntimeReloadInput = {
    readonly revision: number
    readonly providers: readonly {
        readonly providerId: string
        readonly kind: SsoProviderKind
    }[]
}

export type SsoRuntimeReloadOutcome =
    | {
          readonly reloaded: true
          readonly runtimeId: string
          readonly service?: string | undefined
          readonly nodeId?: string | null | undefined
          readonly loadedProviderIds?: readonly string[] | undefined
      }
    | {
          readonly reloaded: false
          readonly reason: 'restart_required'
          readonly detail: string
      }

/** Optional runtime reloader port. Default behavior (absent) persists a typed pending-restart state. */
export interface SsoRuntimeReloaderPort {
    readonly reload: (
        input: SsoRuntimeReloadInput
    ) => Effect.Effect<SsoRuntimeReloadOutcome>
}

/** Optional DNS resolver port for deterministic tests of TXT verification. */
export interface SsoDnsResolverPort {
    readonly resolveTxt: (
        recordName: string
    ) => Effect.Effect<readonly (readonly string[])[], SsoDnsUnavailable>
}

const defaultDnsResolver: SsoDnsResolverPort = {
    resolveTxt: (recordName) =>
        fromAbortable(
            async (signal) => {
                // DNS has no AbortSignal; stop at the call's boundaries.
                signal.throwIfAborted()
                const records = await resolveTxt(recordName)
                signal.throwIfAborted()
                return records
            },
            (cause) =>
                new SsoDnsUnavailable({
                    reason: `DNS TXT lookup for "${recordName}" failed: ${
                        cause instanceof Error
                            ? cause.message
                            : 'resolver unavailable'
                    }`,
                })
        ).pipe(
            Effect.map((records) =>
                records.map((chunks) => [...chunks] as readonly string[])
            )
        ),
}

export type SsoServiceShape = {
    readonly list: () => Effect.Effect<
        {
            readonly items: SsoProviderView[]
            readonly restartRequired: boolean
            readonly revision: number
            readonly status: SsoRuntimeStatusView
        },
        SsoFailure,
        Ambient | DatabasePort | SsoRepository
    >
    readonly status: () => Effect.Effect<
        SsoRuntimeStatusView,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository
    >
    readonly reload: () => Effect.Effect<
        SsoReloadResultView,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository | AuditService
    >
    readonly publicProviders: () => Effect.Effect<
        ReturnType<typeof summarizeSsoProvidersPublic>,
        SsoFailure,
        DatabasePort | SsoRepository
    >
    readonly create: (
        input: CreateSsoProviderCommand
    ) => Effect.Effect<
        SsoProviderView,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository | RoleService | AuditService
    >
    readonly update: (
        id: string,
        input: UpdateSsoProviderCommand
    ) => Effect.Effect<
        SsoProviderView,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository | RoleService | AuditService
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<
        void,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository | AuditService
    >
    readonly probe: (
        input: SsoProbeInput
    ) => Effect.Effect<SsoProbeResult, SsoFailure>
    readonly listDomains: () => Effect.Effect<
        SsoDomainVerificationView[],
        SsoFailure,
        Ambient | DatabasePort | SsoRepository
    >
    readonly createDomainChallenge: (
        domain: string
    ) => Effect.Effect<
        SsoDomainVerificationView,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository
    >
    readonly verifyDomain: (
        id: string
    ) => Effect.Effect<
        SsoDomainVerificationView,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository
    >
    readonly removeDomain: (
        id: string
    ) => Effect.Effect<void, SsoFailure, Ambient | DatabasePort | SsoRepository>
}

type SsoPublicProvider = {
    readonly providerId: string
    readonly name: string
    readonly kind: SsoProviderKind
    readonly emailDomains: readonly string[]
}

function summarizeSsoProvidersPublic(
    rows: readonly SsoProviderRecord[]
): SsoPublicProvider[] {
    return rows
        .map((row) => ({
            providerId: row.providerId,
            name: row.name,
            kind: row.kind,
            emailDomains: [...row.emailDomains],
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
}

/** The provider catalogue and its write rules (`SEC-080`). */
export class SsoService extends Context.Service<SsoService, SsoServiceShape>()(
    'identity/SsoService'
) {
    static readonly live = class SsoServiceImpl implements SsoServiceShape {
        private readonly repository: SsoRepository['Service']
        private readonly reloader: SsoRuntimeReloaderPort | undefined
        private readonly dns: SsoDnsResolverPort

        constructor(
            repository: SsoRepository['Service'],
            reloader?: SsoRuntimeReloaderPort,
            dns?: SsoDnsResolverPort
        ) {
            this.repository = repository
            this.reloader = reloader
            this.dns = dns ?? defaultDnsResolver
        }

        private readStatus(
            rows?: readonly SsoProviderRecord[]
        ): Effect.Effect<SsoRuntimeStatusView, SsoFailure, DatabasePort> {
            const repository = this.repository
            return Effect.gen(function* () {
                const providerRows = rows ?? (yield* repository.list())
                const revision = yield* repository.readConfigRevision()
                const runtimes = yield* repository.listRuntimeStates()
                return toStatusView(
                    deriveSsoRuntimeStatus({
                        revision,
                        enabledProviderIds: providerRows
                            .filter((row) => row.enabled)
                            .map((row) => row.providerId),
                        runtimes,
                    })
                )
            })
        }

        list(): ReturnType<SsoServiceShape['list']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:read')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:read',
                    })
                }
                const rows = yield* repository.list()
                const status = yield* this.readStatus(rows)
                return {
                    items: rows.map(toSsoProviderView),
                    restartRequired: status.restartRequired,
                    revision: status.revision,
                    status,
                }
            })
        }

        status(): ReturnType<SsoServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:read')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:read',
                    })
                }
                return yield* this.readStatus()
            })
        }

        reload(): ReturnType<SsoServiceShape['reload']> {
            const repository = this.repository
            const reloader = this.reloader
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const rows = yield* repository.list()
                const revision = yield* repository.readConfigRevision()
                const enabled = rows.filter((row) => row.enabled)
                const outcome: SsoRuntimeReloadOutcome =
                    reloader === undefined
                        ? {
                              reloaded: false,
                              reason: 'restart_required',
                              detail: 'restart_required: the auth runtime builds its static Better Auth handler at boot; restart the API to apply provider changes',
                          }
                        : yield* reloader.reload({
                              revision,
                              providers: enabled.map((row) => ({
                                  providerId: row.providerId,
                                  kind: row.kind,
                              })),
                          })
                const audit = yield* AuditService
                if (outcome.reloaded) {
                    const runtime = yield* repository.upsertRuntimeState({
                        runtimeId: outcome.runtimeId,
                        service: outcome.service ?? 'identity',
                        nodeId: outcome.nodeId ?? null,
                        loadedRevision: revision,
                        loadedProviderIds:
                            outcome.loadedProviderIds === undefined
                                ? enabled.map((row) => row.providerId)
                                : [...outcome.loadedProviderIds],
                        status: 'loaded',
                        lastError: null,
                        loadedAt: new Date(),
                    })
                    const status = yield* this.readStatus(rows)
                    yield* audit.record({
                        action: 'sso-provider-updated',
                        actorId: actor.userId,
                        targetId: runtime.id,
                        detail: {
                            reload: status.status,
                            runtimeId: runtime.runtimeId,
                            revision,
                        },
                    })
                    const current = status.status === 'current'
                    return {
                        reloaded: current,
                        status: current ? 'loaded' : 'pending_restart',
                        reason: current ? null : 'restart_required',
                        revision: status.revision,
                        loadedRevision: status.loadedRevision,
                        pendingProviderIds: [...status.pendingProviderIds],
                        runtimes: status.runtimes,
                        lastError: status.lastError,
                    }
                }
                const pending = yield* repository.markRuntimePending({
                    runtimeId: 'identity',
                    service: 'identity',
                    lastError: outcome.detail,
                })
                const status = yield* this.readStatus(rows)
                yield* audit.record({
                    action: 'sso-provider-updated',
                    actorId: actor.userId,
                    targetId: pending.id,
                    detail: {
                        reload: 'pending_restart',
                        reason: 'restart_required',
                        revision,
                    },
                })
                return {
                    reloaded: false,
                    status: 'pending_restart',
                    reason: 'restart_required',
                    revision: status.revision,
                    loadedRevision: status.loadedRevision,
                    pendingProviderIds: [...status.pendingProviderIds],
                    runtimes: status.runtimes,
                    lastError: outcome.detail,
                }
            })
        }

        publicProviders(): ReturnType<SsoServiceShape['publicProviders']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const rows = yield* repository.enabled()
                // Public metadata needs no secret: the sealed column is not even opened here.
                return summarizeSsoProvidersPublic(rows)
            })
        }

        create(
            input: Parameters<SsoServiceShape['create']>[0]
        ): ReturnType<SsoServiceShape['create']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                if (
                    (yield* repository.findByProviderId(input.providerId)) !==
                    null
                ) {
                    return yield* new SsoInvalid({
                        reason: `provider id "${input.providerId}" is already in use`,
                    })
                }
                const kind = input.kind
                const domains = yield* normalizeDomainsStrict(
                    input.emailDomains
                )
                yield* assertDomainsUnambiguous(repository, domains, undefined)
                if (domains.length > 0) {
                    yield* assertDomainsVerified(repository, domains, undefined)
                }
                const roleMappings = yield* validateRoleMappings(
                    actor,
                    input.roleMappings,
                    input.defaultRole
                )

                let idpCertificatePem: string | null = input.idpCertificatePem
                let idpCertificates: readonly string[] = input.idpCertificates
                if (kind === 'saml') {
                    const validated = yield* validateSamlConfig({
                        metadataUrl: input.metadataUrl,
                        idpEntityId: input.idpEntityId,
                        idpSsoUrl: input.idpSsoUrl,
                        idpSloUrl: input.idpSloUrl,
                        idpCertificatePem: input.idpCertificatePem,
                        idpCertificates: input.idpCertificates,
                        wantAssertionsSigned: input.wantAssertionsSigned,
                        wantResponseSigned: input.wantResponseSigned,
                        signRequests: input.signRequests,
                        hasSpPrivateKey:
                            input.spPrivateKey !== undefined &&
                            input.spPrivateKey.trim() !== '',
                    })
                    idpCertificatePem = validated.idpCertificatePem
                    idpCertificates = validated.idpCertificates
                    yield* guardSsoEndpoints({ metadataUrl: input.metadataUrl })
                } else {
                    yield* validateOAuthConfig({
                        clientId: input.clientId,
                        hasClientSecret:
                            input.clientSecret !== undefined &&
                            input.clientSecret.trim() !== '',
                        discoveryUrl: input.discoveryUrl,
                        authorizationUrl: input.authorizationUrl,
                        tokenUrl: input.tokenUrl,
                        userInfoUrl: input.userInfoUrl,
                    })
                    yield* assertOAuthEndpointsHttps({
                        discoveryUrl: input.discoveryUrl,
                        authorizationUrl: input.authorizationUrl,
                        tokenUrl: input.tokenUrl,
                        userInfoUrl: input.userInfoUrl,
                    })
                    yield* guardSsoEndpoints({
                        discoveryUrl: input.discoveryUrl,
                        authorizationUrl: input.authorizationUrl,
                        tokenUrl: input.tokenUrl,
                        userInfoUrl: input.userInfoUrl,
                    })
                }

                let clientSecretSealed: string | null = null
                if (kind !== 'saml') {
                    const clientSecret = input.clientSecret
                    if (
                        clientSecret === undefined ||
                        clientSecret.trim() === ''
                    ) {
                        return yield* new SsoInvalid({
                            reason: 'a client secret is required for OIDC and OAuth 2.0 providers',
                        })
                    }
                    const secret = yield* platformSecretEffect()
                    clientSecretSealed = sealSsoSecret(secret, clientSecret)
                }
                let spPrivateKeySealed: string | null = null
                if (
                    kind === 'saml' &&
                    input.spPrivateKey !== undefined &&
                    input.spPrivateKey.trim() !== ''
                ) {
                    const secret = yield* platformSecretEffect()
                    spPrivateKeySealed = sealSsoSecret(
                        secret,
                        input.spPrivateKey
                    )
                }

                const created = yield* repository.create({
                    providerId: input.providerId,
                    name: input.name,
                    kind,
                    discoveryUrl: input.discoveryUrl,
                    authorizationUrl: input.authorizationUrl,
                    tokenUrl: input.tokenUrl,
                    userInfoUrl: input.userInfoUrl,
                    clientId: kind === 'saml' ? null : input.clientId,
                    clientSecretSealed,
                    metadataUrl: input.metadataUrl,
                    idpEntityId: input.idpEntityId,
                    idpSsoUrl: input.idpSsoUrl,
                    idpSloUrl: input.idpSloUrl,
                    idpCertificatePem,
                    idpCertificates,
                    spEntityId: input.spEntityId,
                    nameIdFormat: input.nameIdFormat,
                    attributeMapping: input.attributeMapping,
                    signRequests: input.signRequests,
                    spPrivateKeySealed,
                    wantAssertionsSigned: input.wantAssertionsSigned,
                    wantResponseSigned: input.wantResponseSigned,
                    scopes: input.scopes,
                    emailDomains: domains,
                    groupClaim: input.groupClaim,
                    roleMappings,
                    defaultRole: input.defaultRole,
                    jitProvisioning: input.jitProvisioning,
                    enabled: input.enabled,
                    createdBy: actor.userId,
                })
                if (domains.length > 0) {
                    yield* repository.assignDomainOwners(created.id, domains)
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'sso-provider-created',
                    actorId: actor.userId,
                    targetId: created.id,
                    detail: {
                        providerId: created.providerId,
                        kind: created.kind,
                        emailDomains: domains,
                    },
                })
                return toSsoProviderView(created)
            })
        }

        update(
            id: string,
            input: Parameters<SsoServiceShape['update']>[1]
        ): ReturnType<SsoServiceShape['update']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const existing = yield* repository.findById(id)
                if (existing === null) return yield* new SsoNotFound({ id })

                const kind = input.kind ?? existing.kind
                let domains: readonly string[]
                if (input.emailDomains === undefined) {
                    domains = existing.emailDomains
                } else {
                    domains = yield* normalizeDomainsStrict(input.emailDomains)
                    yield* assertDomainsUnambiguous(repository, domains, id)
                    if (domains.length > 0) {
                        yield* assertDomainsVerified(repository, domains, id)
                    }
                }

                let roleMappings: readonly {
                    readonly value: string
                    readonly role: string
                }[]
                if (
                    input.roleMappings === undefined &&
                    input.defaultRole === undefined
                ) {
                    roleMappings = existing.roleMappings
                } else {
                    roleMappings = yield* validateRoleMappings(
                        actor,
                        input.roleMappings ?? existing.roleMappings,
                        input.defaultRole === undefined
                            ? existing.defaultRole
                            : input.defaultRole
                    )
                }

                const merged = {
                    kind,
                    discoveryUrl:
                        input.discoveryUrl === undefined
                            ? existing.discoveryUrl
                            : input.discoveryUrl,
                    authorizationUrl:
                        input.authorizationUrl === undefined
                            ? existing.authorizationUrl
                            : input.authorizationUrl,
                    tokenUrl:
                        input.tokenUrl === undefined
                            ? existing.tokenUrl
                            : input.tokenUrl,
                    userInfoUrl:
                        input.userInfoUrl === undefined
                            ? existing.userInfoUrl
                            : input.userInfoUrl,
                    clientId:
                        kind === 'saml'
                            ? null
                            : input.clientId === undefined
                              ? existing.clientId
                              : input.clientId,
                    metadataUrl:
                        input.metadataUrl === undefined
                            ? existing.metadataUrl
                            : input.metadataUrl,
                    idpEntityId:
                        input.idpEntityId === undefined
                            ? existing.idpEntityId
                            : input.idpEntityId,
                    idpSsoUrl:
                        input.idpSsoUrl === undefined
                            ? existing.idpSsoUrl
                            : input.idpSsoUrl,
                    idpSloUrl:
                        input.idpSloUrl === undefined
                            ? existing.idpSloUrl
                            : input.idpSloUrl,
                    idpCertificatePem:
                        input.idpCertificatePem === undefined
                            ? existing.idpCertificatePem
                            : input.idpCertificatePem,
                    idpCertificates:
                        input.idpCertificates ?? existing.idpCertificates,
                    spEntityId:
                        input.spEntityId === undefined
                            ? existing.spEntityId
                            : input.spEntityId,
                    nameIdFormat: input.nameIdFormat ?? existing.nameIdFormat,
                    attributeMapping:
                        input.attributeMapping ?? existing.attributeMapping,
                    signRequests: input.signRequests ?? existing.signRequests,
                    wantAssertionsSigned:
                        input.wantAssertionsSigned ??
                        existing.wantAssertionsSigned,
                    wantResponseSigned:
                        input.wantResponseSigned ?? existing.wantResponseSigned,
                }

                let idpCertificatePem = merged.idpCertificatePem
                let idpCertificates = merged.idpCertificates
                if (kind === 'saml') {
                    const validated = yield* validateSamlConfig({
                        metadataUrl: merged.metadataUrl,
                        idpEntityId: merged.idpEntityId,
                        idpSsoUrl: merged.idpSsoUrl,
                        idpSloUrl: merged.idpSloUrl,
                        idpCertificatePem: merged.idpCertificatePem,
                        idpCertificates: merged.idpCertificates,
                        wantAssertionsSigned: merged.wantAssertionsSigned,
                        wantResponseSigned: merged.wantResponseSigned,
                        signRequests: merged.signRequests,
                        hasSpPrivateKey:
                            (input.spPrivateKey !== undefined &&
                                input.spPrivateKey.trim() !== '') ||
                            existing.spPrivateKeySealed !== null,
                    })
                    idpCertificatePem = validated.idpCertificatePem
                    idpCertificates = validated.idpCertificates
                    yield* guardSsoEndpoints({
                        metadataUrl: merged.metadataUrl,
                    })
                } else {
                    yield* validateOAuthConfig({
                        clientId: merged.clientId,
                        hasClientSecret:
                            (input.clientSecret !== undefined &&
                                input.clientSecret.trim() !== '') ||
                            existing.clientSecretSealed !== null,
                        discoveryUrl: merged.discoveryUrl,
                        authorizationUrl: merged.authorizationUrl,
                        tokenUrl: merged.tokenUrl,
                        userInfoUrl: merged.userInfoUrl,
                    })
                    yield* assertOAuthEndpointsHttps({
                        discoveryUrl: merged.discoveryUrl,
                        authorizationUrl: merged.authorizationUrl,
                        tokenUrl: merged.tokenUrl,
                        userInfoUrl: merged.userInfoUrl,
                    })
                    yield* guardSsoEndpoints({
                        discoveryUrl: merged.discoveryUrl,
                        authorizationUrl: merged.authorizationUrl,
                        tokenUrl: merged.tokenUrl,
                        userInfoUrl: merged.userInfoUrl,
                    })
                }

                let clientSecretSealed: string | null =
                    kind === 'saml' ? null : existing.clientSecretSealed
                if (kind !== 'saml' && input.clientSecret !== undefined) {
                    const secret = yield* platformSecretEffect()
                    clientSecretSealed = sealSsoSecret(
                        secret,
                        input.clientSecret
                    )
                }
                let spPrivateKeySealed: string | null =
                    kind === 'saml' ? existing.spPrivateKeySealed : null
                if (
                    kind === 'saml' &&
                    input.spPrivateKey !== undefined &&
                    input.spPrivateKey.trim() !== ''
                ) {
                    const secret = yield* platformSecretEffect()
                    spPrivateKeySealed = sealSsoSecret(
                        secret,
                        input.spPrivateKey
                    )
                }

                const patch: UpdateSsoProviderInput = {
                    name: input.name ?? existing.name,
                    kind,
                    discoveryUrl: merged.discoveryUrl,
                    authorizationUrl: merged.authorizationUrl,
                    tokenUrl: merged.tokenUrl,
                    userInfoUrl: merged.userInfoUrl,
                    clientId: merged.clientId,
                    clientSecretSealed,
                    metadataUrl: merged.metadataUrl,
                    idpEntityId: merged.idpEntityId,
                    idpSsoUrl: merged.idpSsoUrl,
                    idpSloUrl: merged.idpSloUrl,
                    idpCertificatePem,
                    idpCertificates,
                    spEntityId: merged.spEntityId,
                    nameIdFormat: merged.nameIdFormat,
                    attributeMapping: merged.attributeMapping,
                    signRequests: merged.signRequests,
                    spPrivateKeySealed,
                    wantAssertionsSigned: merged.wantAssertionsSigned,
                    wantResponseSigned: merged.wantResponseSigned,
                    scopes: input.scopes ?? existing.scopes,
                    emailDomains: domains,
                    groupClaim: input.groupClaim ?? existing.groupClaim,
                    roleMappings,
                    defaultRole:
                        input.defaultRole === undefined
                            ? existing.defaultRole
                            : input.defaultRole,
                    jitProvisioning:
                        input.jitProvisioning ?? existing.jitProvisioning,
                    enabled: input.enabled ?? existing.enabled,
                }
                const updated = yield* repository.update(id, patch)
                if (updated === null) return yield* new SsoNotFound({ id })
                if (input.emailDomains !== undefined) {
                    yield* repository.assignDomainOwners(id, domains)
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'sso-provider-updated',
                    actorId: actor.userId,
                    targetId: id,
                    detail: {
                        providerId: updated.providerId,
                        kind: updated.kind,
                        enabled: updated.enabled,
                    },
                })
                return toSsoProviderView(updated)
            })
        }

        remove(id: string): ReturnType<SsoServiceShape['remove']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const existing = yield* repository.findById(id)
                if (existing === null) return yield* new SsoNotFound({ id })
                const outcome = yield* repository.remove(id)
                if (!outcome.removed) return yield* new SsoNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'sso-provider-removed',
                    actorId: actor.userId,
                    targetId: id,
                    detail: {
                        providerId: existing.providerId,
                        deprovisionedUsers: outcome.deprovisionedUserIds.length,
                    },
                })
            })
        }

        probe(input: SsoProbeInput): ReturnType<SsoServiceShape['probe']> {
            const kind =
                input.kind ??
                (input.metadataUrl !== undefined ? 'saml' : 'oidc')
            if (kind === 'saml') {
                const metadataUrl = input.metadataUrl
                if (metadataUrl === undefined) {
                    return Effect.fail(
                        new SsoSamlConfigInvalid({
                            reason: 'a SAML metadata URL is required for the probe',
                        })
                    )
                }
                return fromAbortable(
                    () => probeSamlMetadata(metadataUrl),
                    (cause) =>
                        cause instanceof SsoDiscoveryFailed ||
                        cause instanceof SsoSamlConfigInvalid
                            ? cause
                            : new SsoDiscoveryFailed({
                                  reason: 'the SAML metadata could not be read',
                              })
                ).pipe(
                    Effect.map((metadata): SsoProbeResult => ({
                        kind: 'saml',
                        issuer: null,
                        authorizationEndpoint: null,
                        tokenEndpoint: null,
                        userInfoEndpoint: null,
                        supportsIdToken: false,
                        metadata: {
                            entityId: metadata.entityId,
                            ssoUrl: metadata.ssoUrl,
                            sloUrl: metadata.sloUrl,
                            certificatePem: metadata.certificatePem,
                            certificates: [...metadata.certificates],
                            nameIdFormats: [...metadata.nameIdFormats],
                        },
                    }))
                )
            }
            const discoveryUrl = input.discoveryUrl
            if (discoveryUrl === undefined) {
                return Effect.fail(
                    new SsoInvalid({
                        reason: 'a discovery URL is required for the probe',
                    })
                )
            }
            return fromAbortable(
                () => probeSsoDiscovery(discoveryUrl),
                (cause) =>
                    cause instanceof SsoDiscoveryFailed
                        ? cause
                        : new SsoDiscoveryFailed({
                              reason: 'the discovery document could not be read',
                          })
            ).pipe(
                Effect.map((probe): SsoProbeResult => ({
                    kind,
                    issuer: probe.issuer,
                    authorizationEndpoint: probe.authorizationEndpoint,
                    tokenEndpoint: probe.tokenEndpoint,
                    userInfoEndpoint: probe.userInfoEndpoint,
                    supportsIdToken: probe.supportsIdToken,
                    metadata: null,
                }))
            )
        }

        listDomains(): ReturnType<SsoServiceShape['listDomains']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:read')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:read',
                    })
                }
                const rows = yield* repository.listDomains()
                return rows.map(toDomainView)
            })
        }

        createDomainChallenge(
            domainInput: string
        ): ReturnType<SsoServiceShape['createDomainChallenge']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const domain = yield* normalizeDomainStrict(domainInput)
                const existing = yield* repository.findDomainByDomain(domain)
                if (existing !== null && existing.status === 'verified') {
                    return toDomainView(existing)
                }
                const verificationToken = `deployer-sso-verify=${randomBytes(24).toString('hex')}`
                const recordName = `_deployer-sso-verify.${domain}`
                const row = yield* repository.upsertDomainChallenge({
                    domain,
                    verificationToken,
                    recordName,
                    createdBy: actor.userId,
                })
                return toDomainView(row)
            })
        }

        verifyDomain(id: string): ReturnType<SsoServiceShape['verifyDomain']> {
            const repository = this.repository
            const dns = this.dns
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const record = yield* repository.findDomainById(id)
                if (record === null) {
                    return yield* new SsoDomainVerificationNotFound({ id })
                }
                const lookup = yield* dns.resolveTxt(record.recordName).pipe(
                    Effect.match({
                        onFailure: (error) => ({
                            ok: false as const,
                            error,
                        }),
                        onSuccess: (records) => ({
                            ok: true as const,
                            records,
                        }),
                    })
                )
                if (!lookup.ok) {
                    const error = lookup.error
                    yield* repository.recordDomainCheck(id, {
                        status: 'failed',
                        lastError: error.reason,
                    })
                    return yield* error
                }
                const entries = lookup.records.map((chunks) =>
                    chunks.join('').trim()
                )
                const matched = entries.some((entry) =>
                    entry.includes(record.verificationToken)
                )
                if (!matched) {
                    const reason = `DNS TXT record for "${record.recordName}" did not contain the verification token`
                    const checked = yield* repository.recordDomainCheck(id, {
                        status: 'failed',
                        lastError: reason,
                    })
                    return yield* new SsoDomainVerificationFailed({
                        reason: `${reason} (attempt ${String(checked?.attempts ?? record.attempts + 1)})`,
                    })
                }
                const updated = yield* repository.recordDomainCheck(id, {
                    status: 'verified',
                    lastError: null,
                    verifiedAt: new Date(),
                })
                if (updated === null) {
                    return yield* new SsoDomainVerificationNotFound({ id })
                }
                return toDomainView(updated)
            })
        }

        removeDomain(id: string): ReturnType<SsoServiceShape['removeDomain']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const deleted = yield* repository.deleteDomain(id)
                if (!deleted) {
                    return yield* new SsoDomainVerificationNotFound({ id })
                }
            })
        }
    }
}

function assertHttpsEndpoint(
    raw: string,
    label: string,
    error: (reason: string) => SsoFailure
): void {
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        throw error(`${label} is not a valid URL`)
    }
    if (url.protocol !== 'https:') {
        throw error(`${label} must use https`)
    }
    if (url.username !== '' || url.password !== '') {
        throw error(`${label} must not embed credentials`)
    }
}

function validateOAuthConfig(input: {
    readonly clientId: string | null
    readonly hasClientSecret: boolean
    readonly discoveryUrl: string | null
    readonly authorizationUrl: string | null
    readonly tokenUrl: string | null
    readonly userInfoUrl: string | null
}): Effect.Effect<void, SsoInvalid> {
    if (input.clientId === null || input.clientId.trim() === '') {
        return Effect.fail(
            new SsoInvalid({
                reason: 'a client id is required for OIDC and OAuth 2.0 providers',
            })
        )
    }
    if (!input.hasClientSecret) {
        return Effect.fail(
            new SsoInvalid({
                reason: 'a client secret is required for OIDC and OAuth 2.0 providers',
            })
        )
    }
    if (
        input.discoveryUrl === null &&
        (input.authorizationUrl === null ||
            input.authorizationUrl.trim() === '' ||
            input.tokenUrl === null ||
            input.tokenUrl.trim() === '')
    ) {
        return Effect.fail(
            new SsoInvalid({
                reason: 'a provider needs a discovery URL or both authorization and token URLs',
            })
        )
    }
    return Effect.void
}

function assertOAuthEndpointsHttps(input: {
    readonly discoveryUrl: string | null
    readonly authorizationUrl: string | null
    readonly tokenUrl: string | null
    readonly userInfoUrl: string | null
}): Effect.Effect<void, SsoInvalid> {
    return fromAbortable(
        (signal) => {
            const endpoints: [string | null, string][] = [
                [input.discoveryUrl, 'discoveryUrl'],
                [input.authorizationUrl, 'authorizationUrl'],
                [input.tokenUrl, 'tokenUrl'],
                [input.userInfoUrl, 'userInfoUrl'],
            ]
            for (const [url, label] of endpoints) {
                if (url === null || url.trim() === '') continue
                signal.throwIfAborted()
                assertHttpsEndpoint(
                    url,
                    label,
                    (reason) => new SsoInvalid({ reason })
                )
                signal.throwIfAborted()
            }
            return Promise.resolve()
        },
        (cause) =>
            cause instanceof SsoInvalid
                ? cause
                : new SsoInvalid({
                      reason:
                          cause instanceof Error
                              ? cause.message
                              : 'an SSO endpoint could not be validated',
                  })
    ).pipe(Effect.asVoid)
}

function validateSamlConfig(input: {
    readonly metadataUrl: string | null
    readonly idpEntityId: string | null
    readonly idpSsoUrl: string | null
    readonly idpSloUrl: string | null
    readonly idpCertificatePem: string | null
    readonly idpCertificates: readonly string[]
    readonly wantAssertionsSigned: boolean
    readonly wantResponseSigned: boolean
    readonly signRequests: boolean
    readonly hasSpPrivateKey: boolean
}): Effect.Effect<
    {
        readonly idpCertificatePem: string | null
        readonly idpCertificates: readonly string[]
    },
    SsoSamlConfigInvalid
> {
    return Effect.gen(function* () {
        const fail = (reason: string) =>
            Effect.fail(new SsoSamlConfigInvalid({ reason }))
        for (const [raw, label] of [
            [input.metadataUrl, 'metadata URL'],
            [input.idpSsoUrl, 'IdP SSO URL'],
            [input.idpSloUrl, 'IdP SLO URL'],
        ] as const) {
            if (raw === null || raw.trim() === '') continue
            yield* fromAbortable(
                (signal) => {
                    // Endpoint validation is synchronous; check before and after
                    // so an interrupted fiber stops here.
                    signal.throwIfAborted()
                    assertHttpsEndpoint(
                        raw,
                        label,
                        (reason) => new SsoSamlConfigInvalid({ reason })
                    )
                    signal.throwIfAborted()
                    return Promise.resolve()
                },
                (cause) =>
                    cause instanceof SsoSamlConfigInvalid
                        ? cause
                        : new SsoSamlConfigInvalid({
                              reason: `${label} could not be validated`,
                          })
            )
        }
        const hasMetadata =
            input.metadataUrl !== null && input.metadataUrl.trim() !== ''
        const certList = [
            input.idpCertificatePem,
            ...input.idpCertificates,
        ].filter(
            (value): value is string => value !== null && value.trim() !== ''
        )
        const hasExplicit =
            input.idpEntityId !== null &&
            input.idpEntityId.trim() !== '' &&
            input.idpSsoUrl !== null &&
            input.idpSsoUrl.trim() !== '' &&
            certList.length > 0
        if (!hasMetadata && !hasExplicit) {
            return yield* fail(
                'a SAML provider needs a metadata URL or IdP entity id, SSO URL and signing certificate'
            )
        }
        if (!input.wantAssertionsSigned && !input.wantResponseSigned) {
            return yield* fail(
                'a SAML provider must require a signed assertion or a signed response'
            )
        }
        if (input.signRequests && !input.hasSpPrivateKey) {
            return yield* fail(
                'signing AuthnRequests requires an SP private key for this provider'
            )
        }
        let idpCertificatePem: string | null = null
        const idpCertificates: string[] = []
        if (
            input.idpCertificatePem !== null &&
            input.idpCertificatePem.trim() !== ''
        ) {
            try {
                idpCertificatePem = normalizeSamlCertificatePem(
                    input.idpCertificatePem
                )
            } catch (error) {
                return yield* fail(
                    error instanceof Error
                        ? error.message
                        : 'the IdP signing certificate is invalid'
                )
            }
        }
        for (const certificate of input.idpCertificates) {
            if (certificate.trim() === '') continue
            try {
                const normalized = normalizeSamlCertificatePem(certificate)
                if (!idpCertificates.includes(normalized)) {
                    idpCertificates.push(normalized)
                }
            } catch (error) {
                return yield* fail(
                    error instanceof Error
                        ? error.message
                        : 'an IdP signing certificate is invalid'
                )
            }
        }
        if (idpCertificatePem === null && idpCertificates.length > 0) {
            // Keep the primary field nullable; the certificate list carries rotation entries.
        }
        return { idpCertificatePem, idpCertificates }
    })
}

/** Every server-fetched endpoint goes through the platform SSRF guard before it is stored. */
function guardSsoEndpoints(endpoints: {
    readonly discoveryUrl?: string | null | undefined
    readonly authorizationUrl?: string | null | undefined
    readonly tokenUrl?: string | null | undefined
    readonly userInfoUrl?: string | null | undefined
    readonly metadataUrl?: string | null | undefined
}): Effect.Effect<void, SsoFailure> {
    return fromAbortable(
        () =>
            assertSafeSsoEndpoints([
                endpoints.discoveryUrl,
                endpoints.authorizationUrl,
                endpoints.tokenUrl,
                endpoints.userInfoUrl,
                endpoints.metadataUrl,
            ]),
        (cause) =>
            cause instanceof SsoDiscoveryFailed
                ? cause
                : new SsoDiscoveryFailed({
                      reason: 'an SSO endpoint could not be validated',
                  })
    )
}

/** Reject two providers that would both claim the same email domain, or two catch-alls. */
function assertDomainsUnambiguous(
    repository: SsoRepository['Service'],
    domains: readonly string[],
    excludeId: string | undefined
): Effect.Effect<void, SsoFailure, DatabasePort> {
    return Effect.gen(function* () {
        const conflicts = yield* repository.conflictingDomains(
            domains,
            excludeId
        )
        if (conflicts.length === 0) return
        return yield* new SsoInvalid({
            reason:
                domains.length === 0
                    ? `"${conflicts[0]?.providerId ?? 'another provider'}" is already the catch-all provider`
                    : `email domain is already claimed by "${conflicts[0]?.providerId ?? 'another provider'}"`,
        })
    })
}

/** Domains used for SSO routing must have a verified DNS TXT ownership proof and not be owned by another provider. */
function assertDomainsVerified(
    repository: SsoRepository['Service'],
    domains: readonly string[],
    providerId: string | undefined
): Effect.Effect<void, SsoFailure, DatabasePort> {
    return Effect.gen(function* () {
        for (const domain of domains) {
            const proof = yield* repository.findDomainByDomain(domain)
            if (proof === null) {
                return yield* new SsoInvalid({
                    reason: `email domain "${domain}" has not been verified; create and verify a DNS TXT challenge first`,
                })
            }
            if (proof.status !== 'verified') {
                return yield* new SsoInvalid({
                    reason: `email domain "${domain}" is not verified (status: ${proof.status})`,
                })
            }
            if (proof.providerId !== null && proof.providerId !== providerId) {
                return yield* new SsoInvalid({
                    reason: `email domain "${domain}" is already verified for another provider`,
                })
            }
        }
    })
}

/**
 * Every mapped/default role must exist as a PLATFORM role and stay under the actor's role ceiling.
 *
 * `superAdmin` can never be mapped through SSO (even by a superAdmin actor), and a role at or above the acting
 * administrator's rank is refused with a typed ceiling error. The role list is the existing catalogue, not a second
 * vocabulary.
 */
function validateRoleMappings(
    actor: { readonly userId: string; readonly role: string },
    mappings: readonly { readonly value: string; readonly role: string }[],
    defaultRole: string | null | undefined
): Effect.Effect<
    { readonly value: string; readonly role: string }[],
    SsoFailure,
    RoleService | DatabasePort
> {
    return Effect.gen(function* () {
        const roles = yield* RoleService
        const actorRole = yield* roles.platformRole(actor.role)
        const actorRank = actorRole?.rank ?? platformRoleRank(actor.role)
        const assertAllowed = (roleName: string) =>
            Effect.gen(function* () {
                if (roleName === 'superAdmin') {
                    return yield* new SsoForbidden({
                        reason: 'role ceiling: superAdmin cannot be mapped through SSO',
                    })
                }
                const role = yield* roles.platformRole(roleName)
                if (role === null) {
                    return yield* new SsoInvalid({
                        reason: `"${roleName}" is not a platform role`,
                    })
                }
                if (actorRank < 0 || role.rank >= actorRank) {
                    return yield* new SsoForbidden({
                        reason: `role ceiling: a ${actor.role} actor may not map "${roleName}" (rank ${String(role.rank)} is not below actor rank ${String(actorRank)})`,
                    })
                }
            })
        const normalized: { value: string; role: string }[] = []
        for (const mapping of mappings) {
            const value = mapping.value.trim()
            if (value === '') {
                return yield* new SsoInvalid({
                    reason: 'a role mapping claim value must not be empty',
                })
            }
            yield* assertAllowed(mapping.role)
            normalized.push({ value, role: mapping.role })
        }
        if (defaultRole !== null && defaultRole !== undefined) {
            yield* assertAllowed(defaultRole)
        }
        return normalized
    })
}
