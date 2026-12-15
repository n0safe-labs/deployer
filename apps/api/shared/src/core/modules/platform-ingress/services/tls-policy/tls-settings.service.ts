/**
 * TlsSettingsService — the singleton TLS/ACME settings row plus the ACME account
 * credentials kept beside it.
 *
 * The settings row is compare-and-set by `rowVersion`: an operator saving from a
 * stale screen is told the settings changed instead of overwriting a newer choice.
 * ACME account material is written only by the issuance path and never returned by
 * the settings view.
 */

import { and, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { tlsSettings } from '@deployer/schema/global/project/domain'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '../../../database/storage'
import {
    TlsSettingsConflict,
    TlsSettingsInvalid,
} from '../../platform-ingress.errors'

import {
    DEFAULT_TLS_POLICY,
    isHttpsDirectoryUrl,
    isUsableAcmeEmail,
    validateTlsPolicy,
    type TlsPolicy,
} from './tls-policy'

export type AcmeSettings = {
    email: string
    ca: 'letsencrypt' | 'zerossl' | 'custom'
    caDirectoryUrl: string
    challenge: 'http-01' | 'dns-01'
    dnsProviderId: string | null
    autoRenewEnabled: boolean
    renewBeforeDays: number
}

export type AcmeSettingsCandidate = {
    readonly email?: unknown
    readonly ca?: unknown
    readonly caDirectoryUrl?: unknown
    readonly challenge?: unknown
    readonly autoRenewEnabled?: unknown
    readonly renewBeforeDays?: unknown
    readonly dnsProviderId?: unknown
}

export type TlsSettingsView = {
    policy: TlsPolicy
    acme: AcmeSettings
    rowVersion: number
    updatedAt: string
    updatedBy: string | null
    acmeAccountUrl: string | null
}

export const ACME_CA_DIRECTORIES: Record<AcmeSettings['ca'], string> = {
    letsencrypt: 'https://acme-v02.api.letsencrypt.org/directory',
    zerossl: 'https://acme.zerossl.com/v2/DV90',
    custom: '',
}

export const DEFAULT_ACME_SETTINGS: AcmeSettings = {
    email: '',
    ca: 'letsencrypt',
    caDirectoryUrl: ACME_CA_DIRECTORIES.letsencrypt,
    challenge: 'http-01',
    dnsProviderId: null,
    autoRenewEnabled: true,
    renewBeforeDays: 30,
}

const TLS_SETTINGS_ID = 'default'

/** Validate the operator's ACME settings; null when valid, else one readable reason. */
export function validateAcmeSettings(
    acme: AcmeSettingsCandidate
): string | null {
    if (typeof acme.email !== 'string' || !isUsableAcmeEmail(acme.email)) {
        return 'ACME needs a usable contact email address (not empty, malformed, or an example.com/net/org address).'
    }
    if (
        acme.ca !== 'letsencrypt' &&
        acme.ca !== 'zerossl' &&
        acme.ca !== 'custom'
    ) {
        return 'Unsupported ACME certificate authority.'
    }
    if (typeof acme.caDirectoryUrl !== 'string') {
        return 'The ACME CA directory URL must be an https:// URL.'
    }
    if (!isHttpsDirectoryUrl(acme.caDirectoryUrl)) {
        return acme.ca === 'custom'
            ? 'Custom ACME needs an https:// CA directory URL.'
            : 'The ACME CA directory URL must be an https:// URL.'
    }
    if (acme.challenge !== 'http-01' && acme.challenge !== 'dns-01') {
        return 'Unsupported ACME challenge type.'
    }
    if (typeof acme.autoRenewEnabled !== 'boolean') {
        return 'ACME auto-renew must be true or false.'
    }
    if (
        typeof acme.renewBeforeDays !== 'number' ||
        !Number.isInteger(acme.renewBeforeDays) ||
        acme.renewBeforeDays < 1 ||
        acme.renewBeforeDays > 90
    ) {
        return 'Renewal lead time must be between 1 and 90 days.'
    }
    if (acme.challenge === 'dns-01') {
        if (
            typeof acme.dnsProviderId !== 'string' ||
            acme.dnsProviderId.trim() === ''
        ) {
            return 'DNS-01 needs a DNS provider account.'
        }
    } else if (
        acme.dnsProviderId !== null &&
        typeof acme.dnsProviderId !== 'string'
    ) {
        return 'The DNS provider account must be a string or empty.'
    }
    return null
}

export type TlsSettingsServiceShape = {
    readonly read: () => Effect.Effect<TlsSettingsView, StorageFailure>
    readonly update: (
        input: {
            policy: TlsPolicy
            acme: AcmeSettings
            rowVersion: number
        },
        actor: { userId: string | null; label: string }
    ) => Effect.Effect<
        TlsSettingsView,
        TlsSettingsConflict | TlsSettingsInvalid | StorageFailure
    >
    readonly acmeAccount: () => Effect.Effect<
        { accountUrl: string; accountKeyPem: string } | null,
        StorageFailure
    >
    readonly saveAcmeAccount: (input: {
        accountUrl: string
        accountKeyPem: string
    }) => Effect.Effect<void, StorageFailure>
}

type TlsSettingsRow = typeof tlsSettings.$inferSelect

function defaultView(): TlsSettingsView {
    return {
        policy: {
            ...DEFAULT_TLS_POLICY,
            cipherSuites: [...DEFAULT_TLS_POLICY.cipherSuites],
            hsts: { ...DEFAULT_TLS_POLICY.hsts },
        },
        acme: { ...DEFAULT_ACME_SETTINGS },
        rowVersion: 0,
        updatedAt: new Date().toISOString(),
        updatedBy: null,
        acmeAccountUrl: null,
    }
}

function toIso(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function viewOf(row: TlsSettingsRow): TlsSettingsView {
    return {
        policy: {
            minVersion: row.tlsMinVersion,
            cipherSuites: [...row.tlsCipherSuites],
            hsts: {
                enabled: row.hstsEnabled,
                maxAgeSeconds: row.hstsMaxAgeSeconds,
                includeSubdomains: row.hstsIncludeSubdomains,
                preload: row.hstsPreload,
            },
            httpsRedirect: row.httpsRedirectEnabled,
        },
        acme: {
            email: row.acmeEmail,
            ca: row.acmeCa,
            caDirectoryUrl: row.acmeCaDirectoryUrl,
            challenge: row.acmeChallenge,
            dnsProviderId: row.acmeDnsProviderId,
            autoRenewEnabled: row.acmeAutoRenewEnabled,
            renewBeforeDays: row.acmeRenewBeforeDays,
        },
        rowVersion: row.rowVersion,
        updatedAt: toIso(row.updatedAt),
        updatedBy: row.updatedBy,
        acmeAccountUrl: row.acmeAccountUrl,
    }
}

export class TlsSettingsService extends Context.Service<
    TlsSettingsService,
    TlsSettingsServiceShape
>()('shared/TlsSettingsService') {
    static readonly live = class TlsSettingsServiceImpl implements TlsSettingsServiceShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >
        ) {}

        read(): ReturnType<TlsSettingsServiceShape['read']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(tlsSettings)
                    .where(eq(tlsSettings.id, TLS_SETTINGS_ID))
                    .limit(1)
            ).pipe(
                Effect.map((rows) => {
                    const row = rows[0]
                    return row === undefined ? defaultView() : viewOf(row)
                })
            )
        }

        update(
            input: {
                policy: TlsPolicy
                acme: AcmeSettings
                rowVersion: number
            },
            actor: { userId: string | null; label: string }
        ): ReturnType<TlsSettingsServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const policyReason = validateTlsPolicy(input.policy)
                if (policyReason !== null) {
                    return yield* Effect.fail(
                        new TlsSettingsInvalid({ reason: policyReason })
                    )
                }
                const acmeReason = validateAcmeSettings(input.acme)
                if (acmeReason !== null) {
                    return yield* Effect.fail(
                        new TlsSettingsInvalid({ reason: acmeReason })
                    )
                }

                const settings = {
                    acmeEmail: input.acme.email,
                    acmeCa: input.acme.ca,
                    acmeCaDirectoryUrl: input.acme.caDirectoryUrl,
                    acmeChallenge: input.acme.challenge,
                    acmeDnsProviderId: input.acme.dnsProviderId,
                    acmeAutoRenewEnabled: input.acme.autoRenewEnabled,
                    acmeRenewBeforeDays: input.acme.renewBeforeDays,
                    tlsMinVersion: input.policy.minVersion,
                    tlsCipherSuites: [...input.policy.cipherSuites],
                    hstsEnabled: input.policy.hsts.enabled,
                    hstsMaxAgeSeconds: input.policy.hsts.maxAgeSeconds,
                    hstsIncludeSubdomains: input.policy.hsts.includeSubdomains,
                    hstsPreload: input.policy.hsts.preload,
                    httpsRedirectEnabled: input.policy.httpsRedirect,
                }

                const result = yield* storage(this.database, (db) =>
                    db.transaction(async (tx) => {
                        const [current] = await tx
                            .select()
                            .from(tlsSettings)
                            .where(eq(tlsSettings.id, TLS_SETTINGS_ID))
                            .limit(1)
                        const currentVersion = current?.rowVersion ?? 0
                        if (input.rowVersion !== currentVersion) {
                            return {
                                kind: 'conflict' as const,
                                currentRevision: currentVersion,
                            }
                        }
                        const nextVersion = currentVersion + 1
                        const now = new Date()
                        if (current === undefined) {
                            const rows = await tx
                                .insert(tlsSettings)
                                .values({
                                    id: TLS_SETTINGS_ID,
                                    ...settings,
                                    rowVersion: nextVersion,
                                    updatedBy: actor.userId,
                                    createdAt: now,
                                    updatedAt: now,
                                })
                                .onConflictDoUpdate({
                                    target: tlsSettings.id,
                                    set: {
                                        ...settings,
                                        rowVersion: nextVersion,
                                        updatedBy: actor.userId,
                                        updatedAt: now,
                                    },
                                    setWhere: sql`${tlsSettings.rowVersion} = ${input.rowVersion}`,
                                })
                                .returning()
                            const row = rows[0]
                            if (row !== undefined) {
                                return { kind: 'ok' as const, row }
                            }
                            const [again] = await tx
                                .select({ rowVersion: tlsSettings.rowVersion })
                                .from(tlsSettings)
                                .where(eq(tlsSettings.id, TLS_SETTINGS_ID))
                                .limit(1)
                            return {
                                kind: 'conflict' as const,
                                currentRevision: again?.rowVersion ?? null,
                            }
                        }
                        const rows = await tx
                            .update(tlsSettings)
                            .set({
                                ...settings,
                                rowVersion: nextVersion,
                                updatedBy: actor.userId,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(tlsSettings.id, TLS_SETTINGS_ID),
                                    eq(tlsSettings.rowVersion, input.rowVersion)
                                )
                            )
                            .returning()
                        const row = rows[0]
                        if (row !== undefined) {
                            return { kind: 'ok' as const, row }
                        }
                        const [again] = await tx
                            .select({ rowVersion: tlsSettings.rowVersion })
                            .from(tlsSettings)
                            .where(eq(tlsSettings.id, TLS_SETTINGS_ID))
                            .limit(1)
                        return {
                            kind: 'conflict' as const,
                            currentRevision: again?.rowVersion ?? null,
                        }
                    })
                )
                if (result.kind === 'conflict') {
                    return yield* Effect.fail(
                        new TlsSettingsConflict({
                            currentRevision: result.currentRevision,
                        })
                    )
                }
                return viewOf(result.row)
            })
        }

        acmeAccount(): ReturnType<TlsSettingsServiceShape['acmeAccount']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(tlsSettings)
                    .where(eq(tlsSettings.id, TLS_SETTINGS_ID))
                    .limit(1)
            ).pipe(
                Effect.map((rows) => {
                    const row = rows[0]
                    if (row === undefined) return null
                    const accountUrl = row.acmeAccountUrl
                    const accountKeyPem = row.acmeAccountKeySealed
                    if (
                        accountUrl === null ||
                        accountUrl.trim() === '' ||
                        accountKeyPem === null ||
                        accountKeyPem.trim() === ''
                    ) {
                        return null
                    }
                    return { accountUrl, accountKeyPem }
                })
            )
        }

        saveAcmeAccount(input: {
            accountUrl: string
            accountKeyPem: string
        }): ReturnType<TlsSettingsServiceShape['saveAcmeAccount']> {
            const now = new Date()
            return storage(this.database, (db) =>
                db
                    .insert(tlsSettings)
                    .values({
                        id: TLS_SETTINGS_ID,
                        acmeEmail: DEFAULT_ACME_SETTINGS.email,
                        acmeCa: DEFAULT_ACME_SETTINGS.ca,
                        acmeCaDirectoryUrl:
                            DEFAULT_ACME_SETTINGS.caDirectoryUrl,
                        acmeChallenge: DEFAULT_ACME_SETTINGS.challenge,
                        acmeDnsProviderId: DEFAULT_ACME_SETTINGS.dnsProviderId,
                        acmeAutoRenewEnabled:
                            DEFAULT_ACME_SETTINGS.autoRenewEnabled,
                        acmeRenewBeforeDays:
                            DEFAULT_ACME_SETTINGS.renewBeforeDays,
                        tlsMinVersion: DEFAULT_TLS_POLICY.minVersion,
                        tlsCipherSuites: [...DEFAULT_TLS_POLICY.cipherSuites],
                        hstsEnabled: DEFAULT_TLS_POLICY.hsts.enabled,
                        hstsMaxAgeSeconds:
                            DEFAULT_TLS_POLICY.hsts.maxAgeSeconds,
                        hstsIncludeSubdomains:
                            DEFAULT_TLS_POLICY.hsts.includeSubdomains,
                        hstsPreload: DEFAULT_TLS_POLICY.hsts.preload,
                        httpsRedirectEnabled: DEFAULT_TLS_POLICY.httpsRedirect,
                        acmeAccountUrl: input.accountUrl,
                        acmeAccountKeySealed: input.accountKeyPem,
                        rowVersion: 1,
                        updatedBy: null,
                        createdAt: now,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: tlsSettings.id,
                        set: {
                            acmeAccountUrl: input.accountUrl,
                            acmeAccountKeySealed: input.accountKeyPem,
                            updatedAt: now,
                        },
                    })
            ).pipe(Effect.asVoid)
        }
    }
}
