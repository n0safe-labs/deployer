import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'
import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    sealSsoSecret,
    summarizeSsoProviders,
    type SsoProviderConfig,
} from '@deployer/auth/server'
import { openSsoSecretWithKeys } from '@deployer/shared/config/auth/sso'
import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'
import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'

import {
    assertSafeSsoEndpoints,
    probeSsoDiscovery,
    type SsoDiscoveryProbe,
} from './sso.discovery'
import {
    SsoDiscoveryFailed,
    SsoForbidden,
    SsoInvalid,
    SsoNotFound,
    type SsoFailure,
} from './sso.errors'
import {
    SsoRepository,
    type SsoProviderRecord,
    type UpdateSsoProviderInput,
} from './sso.repository'

/** The last time the auth runtime loaded the provider list, so a save can say "restart to apply". */
let providersLoadedAt = new Date(0)

/** Called by the boot loader after it hands `sso` to `betterAuthFactory`. */
export function markSsoProvidersLoaded(at: Date = new Date()): void {
    providersLoadedAt = at
}

/** Whether a saved provider postdates the running auth instance. */
export function ssoRestartRequired(
    rows: readonly SsoProviderRecord[]
): boolean {
    return rows.some((row) => row.updatedAt > providersLoadedAt)
}

/**
 * The sso purpose secret that seals provider credentials. The auth module publishes it on boot
 * (`DEPLOYER_SSO_SECRET`); `AUTH_SECRET`/`BETTER_AUTH_SECRET` remain a legacy fallback for nodes whose auth
 * module has not published it yet.
 */
function platformSecret(): string {
    const secret = [
        process.env.DEPLOYER_SSO_SECRET,
        process.env.AUTH_SECRET,
        process.env.BETTER_AUTH_SECRET,
    ].find((value) => value !== undefined && value !== '')
    if (secret === undefined) {
        throw new SsoInvalid({
            reason: 'the node SSO purpose secret is not available; restart the auth module',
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
                    reason: 'the node SSO purpose secret is not available; restart the auth module',
                })
            )
        )
    )
}

/** Normalise the operator's domain list: lowercase, no `@`, no duplicates. */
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
    for (const row of rows) {
        if (!row.enabled) continue
        try {
            providers.push({
                providerId: row.providerId,
                name: row.name,
                ...(row.discoveryUrl === null
                    ? {}
                    : { discoveryUrl: row.discoveryUrl }),
                ...(row.authorizationUrl === null
                    ? {}
                    : { authorizationUrl: row.authorizationUrl }),
                ...(row.tokenUrl === null ? {} : { tokenUrl: row.tokenUrl }),
                ...(row.userInfoUrl === null
                    ? {}
                    : { userInfoUrl: row.userInfoUrl }),
                clientId: row.clientId,
                clientSecret: openSsoSecretWithKeys(row.clientSecretSealed, {
                    sso: [platformSecret()],
                    session: [],
                    legacy: [],
                }),
                scopes: row.scopes,
                emailDomains: row.emailDomains,
                groupClaim: row.groupClaim,
                roleMappings: row.roleMappings,
                ...(row.defaultRole === null
                    ? {}
                    : { defaultRole: row.defaultRole }),
                jitProvisioning: row.jitProvisioning,
            })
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

/** The provider row as the admin screen reads it: no sealed secret, only whether one exists. */
export function toSsoProviderView(row: SsoProviderRecord) {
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
        scopes: [...row.scopes],
        emailDomains: [...row.emailDomains],
        groupClaim: row.groupClaim,
        roleMappings: [...row.roleMappings],
        defaultRole: row.defaultRole,
        jitProvisioning: row.jitProvisioning,
        enabled: row.enabled,
        hasClientSecret: row.clientSecretSealed.length > 0,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type CreateSsoProviderCommand = {
    readonly providerId: string
    readonly name: string
    readonly kind: 'oidc' | 'oauth2'
    readonly discoveryUrl: string | null
    readonly authorizationUrl: string | null
    readonly tokenUrl: string | null
    readonly userInfoUrl: string | null
    readonly clientId: string
    readonly clientSecret: string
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

export type SsoServiceShape = {
    readonly list: () => Effect.Effect<
        {
            readonly items: ReturnType<typeof toSsoProviderView>[]
            readonly restartRequired: boolean
        },
        SsoFailure,
        Ambient | DatabasePort | SsoRepository
    >
    readonly publicProviders: () => Effect.Effect<
        ReturnType<typeof summarizeSsoProviders>,
        SsoFailure,
        DatabasePort | SsoRepository
    >
    readonly create: (
        input: CreateSsoProviderCommand
    ) => Effect.Effect<
        ReturnType<typeof toSsoProviderView>,
        SsoFailure,
        Ambient | DatabasePort | SsoRepository | RoleService | AuditService
    >
    readonly update: (
        id: string,
        input: UpdateSsoProviderInput & { readonly clientSecret?: string }
    ) => Effect.Effect<
        ReturnType<typeof toSsoProviderView>,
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
        discoveryUrl: string
    ) => Effect.Effect<SsoDiscoveryProbe, SsoFailure>
}

/** The provider catalogue and its write rules (`SEC-080`). */
export class SsoService extends Context.Service<SsoService, SsoServiceShape>()(
    'identity/SsoService'
) {
    static readonly live = class SsoServiceImpl implements SsoServiceShape {
        private readonly repository: SsoRepository['Service']

        constructor(repository: SsoRepository['Service']) {
            this.repository = repository
        }

        list(): ReturnType<SsoServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:read')) {
                    return yield* new SsoForbidden({
                        reason: 'actor lacks settings:read',
                    })
                }
                const rows = yield* repository.list()
                return {
                    items: rows.map(toSsoProviderView),
                    restartRequired: ssoRestartRequired(rows),
                }
            })
        }

        publicProviders(): ReturnType<SsoServiceShape['publicProviders']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const rows = yield* repository.enabled()
                // Public metadata needs no secret: the sealed column is not even opened here.
                return rows
                    .map((row) => ({
                        providerId: row.providerId,
                        name: row.name,
                        emailDomains: [...row.emailDomains],
                    }))
                    .sort((a, b) => a.name.localeCompare(b.name))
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
                const domains = normalizeDomains(input.emailDomains)
                yield* assertDomainsUnambiguous(repository, domains, undefined)
                const roleMappings = yield* validateRoleMappings(
                    input.roleMappings,
                    input.defaultRole
                )
                yield* assertEndpointShape(input)
                yield* guardSsoEndpoints(input)

                const secret = yield* platformSecretEffect()
                const created = yield* repository.create({
                    ...input,
                    createdBy: actor.userId,
                    emailDomains: domains,
                    roleMappings,
                    clientSecretSealed: sealSsoSecret(
                        secret,
                        input.clientSecret
                    ),
                })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'sso-provider-created',
                    actorId: actor.userId,
                    targetId: created.id,
                    detail: {
                        providerId: created.providerId,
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
                const domains =
                    input.emailDomains === undefined
                        ? existing.emailDomains
                        : normalizeDomains(input.emailDomains)
                if (input.emailDomains !== undefined) {
                    yield* assertDomainsUnambiguous(repository, domains, id)
                }
                const roleMappings =
                    input.roleMappings === undefined &&
                    input.defaultRole === undefined
                        ? undefined
                        : yield* validateRoleMappings(
                              input.roleMappings ?? existing.roleMappings,
                              input.defaultRole === undefined
                                  ? existing.defaultRole
                                  : input.defaultRole
                          )
                yield* assertEndpointShape({
                    ...existing,
                    ...input,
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
                })
                yield* guardSsoEndpoints({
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
                })

                const secret =
                    input.clientSecret === undefined
                        ? null
                        : yield* platformSecretEffect()
                const updated = yield* repository.update(id, {
                    ...input,
                    ...(input.emailDomains === undefined
                        ? {}
                        : { emailDomains: domains }),
                    ...(roleMappings === undefined ? {} : { roleMappings }),
                    ...(input.clientSecret === undefined || secret === null
                        ? {}
                        : {
                              clientSecretSealed: sealSsoSecret(
                                  secret,
                                  input.clientSecret
                              ),
                          }),
                })
                if (updated === null) return yield* new SsoNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'sso-provider-updated',
                    actorId: actor.userId,
                    targetId: id,
                    detail: { providerId: updated.providerId },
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
                const removed = yield* repository.remove(id)
                if (!removed) return yield* new SsoNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'sso-provider-removed',
                    actorId: actor.userId,
                    targetId: id,
                })
            })
        }

        probe(discoveryUrl: string): ReturnType<SsoServiceShape['probe']> {
            // External HTTP boundary: `probeSsoDiscovery` is Promise-based; keep the bridge narrow here.
            return fromAbortable(
                () => probeSsoDiscovery(discoveryUrl),
                (cause) =>
                    cause instanceof SsoDiscoveryFailed
                        ? cause
                        : new SsoDiscoveryFailed({
                              reason: 'the discovery document could not be read',
                          })
            )
        }
    }
}

function assertEndpointShape(provider: {
    readonly discoveryUrl?: string | null
    readonly authorizationUrl?: string | null
    readonly tokenUrl?: string | null
}): Effect.Effect<void, SsoInvalid> {
    if (
        (provider.discoveryUrl === null ||
            provider.discoveryUrl === undefined) &&
        (provider.authorizationUrl === null ||
            provider.authorizationUrl === undefined ||
            provider.tokenUrl === null ||
            provider.tokenUrl === undefined)
    ) {
        return Effect.fail(
            new SsoInvalid({
                reason: 'a provider needs a discovery URL or both authorization and token URLs',
            })
        )
    }
    return Effect.void
}

/** Every server-fetched endpoint goes through the platform SSRF guard before it is stored. */
function guardSsoEndpoints(endpoints: {
    readonly discoveryUrl?: string | null | undefined
    readonly authorizationUrl?: string | null | undefined
    readonly tokenUrl?: string | null | undefined
    readonly userInfoUrl?: string | null | undefined
}): Effect.Effect<void, SsoFailure> {
    // External SSRF boundary: the resolver-based guard is Promise-based; keep the bridge narrow here.
    return fromAbortable(
        () =>
            assertSafeSsoEndpoints([
                endpoints.discoveryUrl,
                endpoints.authorizationUrl,
                endpoints.tokenUrl,
                endpoints.userInfoUrl,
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

/**
 * Every mapped role must exist and be a PLATFORM role.
 *
 * `user`/`viewer` are lowercase slugs and the role catalogue is the authority; an SSO mapping to a project role would
 * grant a scope the claim knows nothing about.
 */
function validateRoleMappings(
    mappings: readonly { readonly value: string; readonly role: string }[],
    defaultRole: string | null | undefined
): Effect.Effect<
    { readonly value: string; readonly role: string }[],
    SsoFailure,
    RoleService | DatabasePort
> {
    return Effect.gen(function* () {
        const roles = yield* RoleService
        const normalized: { value: string; role: string }[] = []
        for (const mapping of mappings) {
            const role = yield* roles.platformRole(mapping.role)
            if (role === null) {
                return yield* new SsoInvalid({
                    reason: `"${mapping.role}" is not a platform role`,
                })
            }
            normalized.push({ value: mapping.value.trim(), role: mapping.role })
        }
        if (defaultRole !== null && defaultRole !== undefined) {
            const role = yield* roles.platformRole(defaultRole)
            if (role === null) {
                return yield* new SsoInvalid({
                    reason: `"${defaultRole}" is not a platform role`,
                })
            }
        }
        return normalized
    })
}
