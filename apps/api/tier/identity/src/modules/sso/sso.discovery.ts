import { request } from 'node:https'

import {
    parseSamlMetadata,
    SamlMetadataError,
    type SamlIdpMetadata,
} from '@deployer/auth/server'
import {
    pinnedAddressLookup,
    resolveNotificationTarget,
    UnsafeNotificationTarget,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import { SsoDiscoveryFailed, SsoSamlConfigInvalid } from './sso.errors'

/** A discovery document is small; anything bigger is refused rather than buffered. */
const MAX_DISCOVERY_BYTES = 256 * 1024
const DISCOVERY_TIMEOUT_MS = 8_000

export type SsoDiscoveryDocument = {
    readonly issuer: string
    readonly authorization_endpoint: string
    readonly token_endpoint: string
    readonly userinfo_endpoint?: string
    readonly jwks_uri?: string
    readonly end_session_endpoint?: string
    readonly id_token_signing_alg_values_supported?: string[]
}

export type SsoDiscoveryProbe = {
    readonly issuer: string
    readonly authorizationEndpoint: string
    readonly tokenEndpoint: string
    readonly userInfoEndpoint: string | null
    readonly supportsIdToken: boolean
}

/**
 * Fetch an OIDC discovery document through the platform SSRF guard (`SEC-080`).
 *
 * ── WHY THE GUARD IS NOT OPTIONAL ───────────────────────────────────────────
 * The discovery URL is entered by an administrator but fetched by the server, which makes it an SSRF primitive pointed at
 * the platform's own network. `resolveNotificationTarget` refuses loopback/private/link-local/CGNAT/mesh targets and
 * returns the addresses it approved; `pinnedAddressLookup` then hands exactly those to the socket, so DNS rebinding
 * cannot swap a public answer for a private one between the check and the connection.
 *
 * Redirects are NOT followed: an IdP discovery document is served directly, and following a redirect would hand the
 * decision back to the remote server.
 */
export async function fetchSsoDiscovery(
    discoveryUrl: string
): Promise<SsoDiscoveryDocument> {
    let target: Awaited<ReturnType<typeof resolveNotificationTarget>>
    try {
        target = await resolveNotificationTarget(discoveryUrl)
    } catch (error) {
        throw new SsoDiscoveryFailed({
            reason:
                error instanceof UnsafeNotificationTarget
                    ? `discovery URL refused: ${error.message}`
                    : 'discovery URL could not be validated',
        })
    }

    const body = await new Promise<string>((resolve, reject) => {
        const requestUrl = target.url
        const client = request(
            {
                method: 'GET',
                protocol: requestUrl.protocol,
                hostname: requestUrl.hostname,
                port: requestUrl.port === '' ? 443 : Number(requestUrl.port),
                path: `${requestUrl.pathname}${requestUrl.search}`,
                headers: { accept: 'application/json' },
                lookup: pinnedAddressLookup(target.addresses),
                servername: requestUrl.hostname,
                timeout: DISCOVERY_TIMEOUT_MS,
            },
            (response) => {
                if (
                    response.statusCode === undefined ||
                    response.statusCode < 200 ||
                    response.statusCode >= 300
                ) {
                    response.resume()
                    reject(
                        new SsoDiscoveryFailed({
                            reason: `discovery endpoint answered ${String(response.statusCode ?? 'no status')}`,
                        })
                    )
                    return
                }
                const chunks: Buffer[] = []
                let received = 0
                response.on('data', (chunk: Buffer) => {
                    received += chunk.length
                    if (received > MAX_DISCOVERY_BYTES) {
                        response.destroy()
                        reject(
                            new SsoDiscoveryFailed({
                                reason: 'discovery document is too large',
                            })
                        )
                        return
                    }
                    chunks.push(chunk)
                })
                response.on('end', () => {
                    resolve(Buffer.concat(chunks).toString('utf8'))
                })
                response.on('error', () => {
                    reject(
                        new SsoDiscoveryFailed({
                            reason: 'discovery response could not be read',
                        })
                    )
                })
            }
        )
        client.on('timeout', () => {
            client.destroy()
            reject(
                new SsoDiscoveryFailed({
                    reason: 'discovery endpoint timed out',
                })
            )
        })
        client.on('error', () => {
            reject(
                new SsoDiscoveryFailed({
                    reason: 'discovery endpoint could not be reached',
                })
            )
        })
        client.end()
    })

    let parsed: unknown
    try {
        parsed = JSON.parse(body) as unknown
    } catch {
        throw new SsoDiscoveryFailed({
            reason: 'discovery endpoint did not return JSON',
        })
    }
    if (typeof parsed !== 'object' || parsed === null) {
        throw new SsoDiscoveryFailed({
            reason: 'discovery document is not an object',
        })
    }
    const document = parsed as Record<string, unknown>
    if (
        typeof document.issuer !== 'string' ||
        typeof document.authorization_endpoint !== 'string' ||
        typeof document.token_endpoint !== 'string'
    ) {
        throw new SsoDiscoveryFailed({
            reason: 'discovery document is missing issuer, authorization_endpoint or token_endpoint',
        })
    }
    return {
        issuer: document.issuer,
        authorization_endpoint: document.authorization_endpoint,
        token_endpoint: document.token_endpoint,
        ...(typeof document.userinfo_endpoint === 'string'
            ? { userinfo_endpoint: document.userinfo_endpoint }
            : {}),
        ...(typeof document.jwks_uri === 'string'
            ? { jwks_uri: document.jwks_uri }
            : {}),
        ...(typeof document.end_session_endpoint === 'string'
            ? { end_session_endpoint: document.end_session_endpoint }
            : {}),
        ...(Array.isArray(document.id_token_signing_alg_values_supported)
            ? {
                  id_token_signing_alg_values_supported:
                      document.id_token_signing_alg_values_supported.filter(
                          (value): value is string => typeof value === 'string'
                      ),
              }
            : {}),
    }
}

/** The probe the settings form shows before saving: endpoints found, and whether id tokens are verifiable. */
export async function probeSsoDiscovery(
    discoveryUrl: string
): Promise<SsoDiscoveryProbe> {
    const document = await fetchSsoDiscovery(discoveryUrl)
    return {
        issuer: document.issuer,
        authorizationEndpoint: document.authorization_endpoint,
        tokenEndpoint: document.token_endpoint,
        userInfoEndpoint: document.userinfo_endpoint ?? null,
        supportsIdToken:
            (document.id_token_signing_alg_values_supported?.length ?? 0) > 0,
    }
}

export type SsoSamlMetadataProbe = {
    readonly entityId: string
    readonly ssoUrl: string
    readonly sloUrl: string | null
    readonly certificatePem: string | null
    readonly certificates: readonly string[]
    readonly nameIdFormats: readonly string[]
}

/**
 * Fetch an IdP metadata document through the platform SSRF guard (`SEC-080`).
 *
 * Same invariants as OIDC discovery: https only, pinned approved addresses, no redirects, bounded size and timeout.
 * The XML parser refuses DTDs/entities and unreasonable nesting before the fields are returned.
 */
export async function fetchSamlMetadata(
    metadataUrl: string
): Promise<SamlIdpMetadata> {
    let target: Awaited<ReturnType<typeof resolveNotificationTarget>>
    try {
        target = await resolveNotificationTarget(metadataUrl)
    } catch (error) {
        throw new SsoDiscoveryFailed({
            reason:
                error instanceof UnsafeNotificationTarget
                    ? `metadata URL refused: ${error.message}`
                    : 'metadata URL could not be validated',
        })
    }
    if (target.url.protocol !== 'https:') {
        throw new SsoDiscoveryFailed({
            reason: 'metadata URL must use https',
        })
    }
    const body = await new Promise<string>((resolve, reject) => {
        const requestUrl = target.url
        const client = request(
            {
                method: 'GET',
                protocol: requestUrl.protocol,
                hostname: requestUrl.hostname,
                port: requestUrl.port === '' ? 443 : Number(requestUrl.port),
                path: `${requestUrl.pathname}${requestUrl.search}`,
                headers: {
                    accept: 'application/samlmetadata+xml, application/xml, text/xml',
                },
                lookup: pinnedAddressLookup(target.addresses),
                servername: requestUrl.hostname,
                timeout: DISCOVERY_TIMEOUT_MS,
            },
            (response) => {
                const status = response.statusCode
                if (status !== undefined && status >= 300 && status < 400) {
                    response.resume()
                    reject(
                        new SsoDiscoveryFailed({
                            reason: `metadata endpoint answered ${String(status)}; redirects are not followed`,
                        })
                    )
                    return
                }
                if (status === undefined || status < 200 || status >= 300) {
                    response.resume()
                    reject(
                        new SsoDiscoveryFailed({
                            reason: `metadata endpoint answered ${String(status ?? 'no status')}`,
                        })
                    )
                    return
                }
                const chunks: Buffer[] = []
                let received = 0
                response.on('data', (chunk: Buffer) => {
                    received += chunk.length
                    if (received > MAX_DISCOVERY_BYTES) {
                        response.destroy()
                        reject(
                            new SsoDiscoveryFailed({
                                reason: 'SAML metadata document is too large',
                            })
                        )
                        return
                    }
                    chunks.push(chunk)
                })
                response.on('end', () => {
                    resolve(Buffer.concat(chunks).toString('utf8'))
                })
                response.on('error', () => {
                    reject(
                        new SsoDiscoveryFailed({
                            reason: 'metadata response could not be read',
                        })
                    )
                })
            }
        )
        client.on('timeout', () => {
            client.destroy()
            reject(
                new SsoDiscoveryFailed({
                    reason: 'metadata endpoint timed out',
                })
            )
        })
        client.on('error', () => {
            reject(
                new SsoDiscoveryFailed({
                    reason: 'metadata endpoint could not be reached',
                })
            )
        })
        client.end()
    })
    try {
        return parseSamlMetadata(body)
    } catch (error) {
        if (error instanceof SamlMetadataError) {
            throw new SsoSamlConfigInvalid({
                reason: `SAML metadata refused: ${error.message}`,
            })
        }
        throw new SsoSamlConfigInvalid({
            reason: 'SAML metadata could not be parsed',
        })
    }
}

export async function probeSamlMetadata(
    metadataUrl: string
): Promise<SsoSamlMetadataProbe> {
    const metadata = await fetchSamlMetadata(metadataUrl)
    return {
        entityId: metadata.entityId,
        ssoUrl: metadata.ssoUrl,
        sloUrl: metadata.sloUrl,
        certificatePem: metadata.certificates[0] ?? null,
        certificates: [...metadata.certificates],
        nameIdFormats: [...metadata.nameIdFormats],
    }
}

/**
 * Validate every server-fetched endpoint before a provider is saved.
 *
 * The discovery, token and user-info endpoints are called by the SERVER, so each is an SSRF surface. Saving a provider
 * that points into the platform's own network would make the next sign-in (or the boot-time discovery fetch) do the
 * attacker's request. The guard resolves and checks the host; the plugin still fetches by name at boot, so this is the
 * write-time gate — `probeSsoDiscovery` is the pinned-read path used by the form.
 */
export async function assertSafeSsoEndpoints(
    urls: readonly (string | null | undefined)[]
): Promise<void> {
    for (const raw of urls) {
        if (raw === null || raw === undefined || raw === '') continue
        try {
            await resolveNotificationTarget(raw)
        } catch (error) {
            throw new SsoDiscoveryFailed({
                reason:
                    error instanceof UnsafeNotificationTarget
                        ? `endpoint refused: ${error.message}`
                        : 'endpoint could not be validated',
            })
        }
    }
}
