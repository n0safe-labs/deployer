import { Logger } from '@nestjs/common'
import { eq } from 'drizzle-orm'

import {
    defaultSamlSpEntityId,
    openSsoSecret,
    parseSamlMetadata,
    type SsoProviderConfig,
} from '@deployer/auth/server'
import {
    ssoConfigState,
    ssoProviders,
    ssoProviderRuntimeState,
} from '@deployer/schema/global/identity/sso'

import type { AnyRelations } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

const logger = new Logger('SsoProviders')

const METADATA_TIMEOUT_MS = 5_000
const MAX_METADATA_BYTES = 256 * 1024

/**
 * Fetch a SAML metadata document at boot for metadata-only rows.
 *
 * The identity service's write-time probe validates URL safety before saving;
 * boot needs the same fields merged so a metadata-only provider is not skipped.
 * Only https is accepted and responses are bounded.
 */
export async function fetchBootSamlMetadata(
    metadataUrl: string,
    fetchImpl: typeof fetch = fetch
): Promise<ReturnType<typeof parseSamlMetadata>> {
    const url = new URL(metadataUrl)
    if (url.protocol !== 'https:') {
        throw new Error('metadata URL must use https')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, METADATA_TIMEOUT_MS)
    try {
        const response = await fetchImpl(metadataUrl, {
            redirect: 'error',
            signal: controller.signal,
            headers: {
                accept: 'application/samlmetadata+xml, application/xml, text/xml',
            },
        })
        if (!response.ok) {
            throw new Error(
                `metadata endpoint answered ${String(response.status)}`
            )
        }
        const text = await response.text()
        if (Buffer.byteLength(text, 'utf8') > MAX_METADATA_BYTES) {
            throw new Error('SAML metadata document is too large')
        }
        return parseSamlMetadata(text)
    } finally {
        clearTimeout(timer)
    }
}

export type LoadSsoProvidersOptions = {
    readonly serviceName?: string
    readonly nodeId?: string | null
    readonly runtimeId?: string
    readonly fetch?: typeof fetch
}

/**
 * Read the enabled SSO/OIDC providers for the auth runtime (`SEC-080`).
 *
 * Better Auth resolves `socialProviders` while initializing, before a request can query the database, so this runs in the
 * async module factory that builds the instance. A row whose sealed secret cannot be opened is SKIPPED and logged: one
 * rotated-away provider must not take password/passkey sign-in down with it.
 */
export async function loadSsoProviders<TSchema extends AnyRelations>(
    database: NodePgDatabase<TSchema>,
    platformSecret: string,
    options: LoadSsoProvidersOptions = {}
): Promise<SsoProviderConfig[]> {
    let rows: (typeof ssoProviders.$inferSelect)[]
    try {
        rows = await database
            .select()
            .from(ssoProviders)
            .where(eq(ssoProviders.enabled, true))
    } catch {
        // The table may not exist yet (an install upgrading from before 0103, or a setup run that has not migrated):
        // SSO is an optional door, so an unreadable catalogue must not stop password/passkey sign-in from starting.
        logger.warn(
            'SSO providers could not be read; continuing without SSO (has migration 0103 been applied?)'
        )
        return []
    }

    const baseRaw = (
        process.env.NEXT_PUBLIC_API_URL ??
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime public origin fallback, not a build input
        process.env.BASE_URL ??
        ''
    ).replace(/\/+$/, '')
    const authBase =
        baseRaw === ''
            ? ''
            : baseRaw.endsWith('/api/auth')
              ? baseRaw
              : `${baseRaw}/api/auth`

    const providers: SsoProviderConfig[] = []
    for (const row of rows) {
        try {
            if (row.kind === 'saml') {
                let idpEntityId = row.idpEntityId
                let idpSsoUrl = row.idpSsoUrl
                let idpSloUrl = row.idpSloUrl
                let idpCertificatePem = row.idpCertificatePem
                let idpCertificates = [...row.idpCertificates]
                if (
                    (idpEntityId === null ||
                        idpSsoUrl === null ||
                        idpCertificatePem === null) &&
                    row.metadataUrl !== null
                ) {
                    const metadata = await fetchBootSamlMetadata(
                        row.metadataUrl,
                        options.fetch
                    )
                    const certs = metadata.certificates.filter(
                        (cert): cert is string => cert.trim() !== ''
                    )
                    if (idpEntityId === null && metadata.entityId !== '') {
                        idpEntityId = metadata.entityId
                    }
                    if (idpSsoUrl === null && metadata.ssoUrl !== '') {
                        idpSsoUrl = metadata.ssoUrl
                    }
                    if (idpSloUrl === null && metadata.sloUrl !== null) {
                        idpSloUrl = metadata.sloUrl
                    }
                    if (idpCertificatePem === null && certs.length > 0) {
                        idpCertificatePem = certs[0] ?? null
                        idpCertificates = certs.slice(1)
                    }
                }
                const certs = [idpCertificatePem, ...idpCertificates].filter(
                    (c): c is string => c !== null && c.trim() !== ''
                )
                providers.push({
                    providerId: row.providerId,
                    name: row.name,
                    kind: 'saml',
                    ...(row.metadataUrl === null
                        ? {}
                        : { metadataUrl: row.metadataUrl }),
                    ...(idpEntityId === null ? {} : { idpEntityId }),
                    ...(idpSsoUrl === null ? {} : { idpSsoUrl }),
                    ...(idpSloUrl === null ? {} : { idpSloUrl }),
                    ...(idpCertificatePem === null
                        ? {}
                        : { idpCertificatePem }),
                    idpCertificates: certs.slice(1),
                    spEntityId:
                        row.spEntityId ?? defaultSamlSpEntityId(row.providerId),
                    ...(authBase === ''
                        ? {}
                        : {
                              acsUrl: `${authBase}/sso/saml/${encodeURIComponent(row.providerId)}/acs`,
                          }),
                    nameIdFormat: row.nameIdFormat,
                    attributeMapping: row.attributeMapping,
                    signRequests: row.signRequests,
                    ...(row.spPrivateKeySealed === null
                        ? {}
                        : {
                              spPrivateKey: openSsoSecret(
                                  platformSecret,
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
                continue
            }
            if (row.clientId === null || row.clientSecretSealed === null)
                continue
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
                ...(row.tokenUrl === null ? {} : { tokenUrl: row.tokenUrl }),
                ...(row.userInfoUrl === null
                    ? {}
                    : { userInfoUrl: row.userInfoUrl }),
                clientId: row.clientId,
                clientSecret: openSsoSecret(
                    platformSecret,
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
        } catch (error) {
            logger.warn(
                `SSO provider "${row.providerId}" was skipped: ${
                    error instanceof Error
                        ? error.message
                        : 'its configuration could not be loaded'
                }`
            )
        }
    }

    try {
        const [config] = await database
            .select({ revision: ssoConfigState.revision })
            .from(ssoConfigState)
            .where(eq(ssoConfigState.id, 'platform'))
            .limit(1)
        const revision = config?.revision ?? 0
        const service = options.serviceName ?? 'identity'
        const runtimeId =
            options.runtimeId ?? `${service}:${String(process.pid)}`
        await database
            .insert(ssoProviderRuntimeState)
            .values({
                runtimeId,
                service,
                nodeId: options.nodeId ?? null,
                loadedRevision: revision,
                loadedProviderIds: providers.map((p) => p.providerId),
                status: 'loaded',
                lastError: null,
                loadedAt: new Date(),
                updatedAt: new Date(),
            })
            .onConflictDoUpdate({
                target: ssoProviderRuntimeState.runtimeId,
                set: {
                    loadedRevision: revision,
                    loadedProviderIds: providers.map((p) => p.providerId),
                    status: 'loaded',
                    lastError: null,
                    loadedAt: new Date(),
                    updatedAt: new Date(),
                },
            })
    } catch (error) {
        logger.warn(
            `SSO runtime state could not be recorded: ${
                error instanceof Error ? error.message : String(error)
            }`
        )
    }
    return providers
}
