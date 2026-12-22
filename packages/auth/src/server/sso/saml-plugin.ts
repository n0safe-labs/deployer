import { randomBytes } from 'node:crypto'

import { createAuthEndpoint } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import z from 'zod/v4'

import { mapSsoProfile, SsoSignInRefused } from './mapping'
import {
    claimSamlAssertion,
    SsoSamlAdapterUnavailable,
    SsoSamlValidationError,
    validateSamlResponse,
} from './saml-assertion'
import {
    buildSamlAuthnRequest,
    buildSamlRedirectUrl,
    buildSpMetadata,
    DEFAULT_SAML_NAME_ID_FORMAT,
} from './saml-metadata'

import type { SsoProviderConfig } from './types'
import type { AuthAuditSink } from '../../audit/events'
import type { BetterAuthPlugin } from 'better-auth'

/** Deterministic SP entity id when the operator did not configure one. */
export function defaultSamlSpEntityId(providerId: string): string {
    return `urn:deployer:sso:sp:${providerId}`
}

/** Typed refusal returned by SAML endpoints when the static provider list does not contain the provider. */
export interface SamlProviderRefusal {
    readonly code: 'sso_provider_not_loaded'
    readonly reason: 'restart_required'
    readonly message: string
}

export function samlProviderNotLoadedRefusal(
    providerId: string,
    detail = 'the provider is missing from this auth runtime configuration'
): SamlProviderRefusal {
    return {
        code: 'sso_provider_not_loaded',
        reason: 'restart_required',
        message: `SAML provider "${providerId}" is not loaded: restart_required (${detail})`,
    }
}

export interface SamlPluginOptions {
    readonly audit?: AuthAuditSink
}

/** The user columns the SAML ACS needs; Better Auth's core User type does not include the platform's role/banned fields. */
interface SamlUser {
    readonly id: string
    readonly email: string
    readonly name: string
    readonly emailVerified: boolean
    readonly role?: string | null
    readonly banned?: boolean | null
}

const REQUEST_TTL_MS = 10 * 60 * 1000

export function buildSamlPlugin(
    providers: readonly SsoProviderConfig[],
    options: SamlPluginOptions = {}
): BetterAuthPlugin {
    const byId = new Map<string, SsoProviderConfig>()
    for (const provider of providers) {
        if (provider.kind !== 'saml') {
            throw new Error(
                `SSO provider "${provider.providerId}" is not configured as SAML`
            )
        }
        if (byId.has(provider.providerId)) {
            throw new Error(
                `Duplicate SAML provider id "${provider.providerId}"`
            )
        }
        byId.set(provider.providerId, provider)
    }

    const providerFor = (providerId: string): SsoProviderConfig | null =>
        byId.get(providerId) ?? null

    const acsUrlFor = (
        contextBaseUrl: string,
        provider: SsoProviderConfig
    ): string =>
        provider.acsUrl ??
        `${contextBaseUrl.replace(/\/$/, '')}/sso/saml/${provider.providerId}/acs`

    const trustedRedirect = (
        ctx: {
            context: {
                trustedOrigins?: readonly string[]
                isTrustedOrigin?: (
                    url: string,
                    settings?: { allowRelativePaths: boolean }
                ) => boolean
            }
        },
        raw: string | undefined
    ): string => {
        const fallback = ctx.context.trustedOrigins?.[0] ?? '/'
        if (raw === undefined || raw.trim() === '') return fallback
        if (typeof ctx.context.isTrustedOrigin === 'function') {
            return ctx.context.isTrustedOrigin(raw, {
                allowRelativePaths: true,
            })
                ? raw
                : fallback
        }
        return raw.startsWith('/') && !raw.startsWith('//') ? raw : fallback
    }

    const refusalResponse = (providerId: string): Response =>
        new Response(JSON.stringify(samlProviderNotLoadedRefusal(providerId)), {
            status: 409,
            headers: { 'content-type': 'application/json' },
        })

    const plugin = {
        id: 'sso-saml',
        version: '1.0.0',
        endpoints: {
            /** SP metadata XML for the IdP administrator. */
            samlMetadata: createAuthEndpoint(
                '/sso/saml/:providerId/metadata',
                { method: 'GET' },
                (ctx) => {
                    const providerId = ctx.params.providerId
                    const provider = providerFor(providerId)
                    if (provider === null) {
                        return Promise.resolve(refusalResponse(providerId))
                    }
                    const xml = buildSpMetadata({
                        entityId:
                            provider.spEntityId ??
                            defaultSamlSpEntityId(provider.providerId),
                        acsUrl: acsUrlFor(ctx.context.baseURL, provider),
                        nameIdFormat:
                            provider.nameIdFormat ??
                            DEFAULT_SAML_NAME_ID_FORMAT,
                    })
                    return Promise.resolve(
                        new Response(xml, {
                            status: 200,
                            headers: {
                                'content-type':
                                    'application/samlmetadata+xml; charset=utf-8',
                                'cache-control': 'no-store',
                            },
                        })
                    )
                }
            ),

            /** SP-initiated login: create request state and redirect to the IdP SSO URL. */
            samlLogin: createAuthEndpoint(
                '/sso/saml/:providerId/login',
                {
                    method: ['GET', 'POST'],
                    query: z
                        .object({ redirect: z.string().max(2048).optional() })
                        .optional(),
                },
                async (ctx) => {
                    const providerId = ctx.params.providerId
                    const provider = providerFor(providerId)
                    if (provider === null) {
                        return refusalResponse(providerId)
                    }
                    const redirect = trustedRedirect(ctx, ctx.query?.redirect)
                    const requestId = `_${randomBytes(16).toString('hex')}`
                    const requestXml = buildSamlAuthnRequest({
                        requestId,
                        issueInstant: new Date(),
                        destination: provider.idpSsoUrl ?? '',
                        acsUrl: acsUrlFor(ctx.context.baseURL, provider),
                        spEntityId:
                            provider.spEntityId ??
                            defaultSamlSpEntityId(provider.providerId),
                        nameIdFormat:
                            provider.nameIdFormat ??
                            DEFAULT_SAML_NAME_ID_FORMAT,
                    })
                    let redirectUrl: string
                    try {
                        redirectUrl = buildSamlRedirectUrl({
                            idpSsoUrl: provider.idpSsoUrl ?? '',
                            requestXml,
                            relayState: requestId,
                            ...(provider.signRequests === true
                                ? { spPrivateKey: provider.spPrivateKey }
                                : {}),
                        })
                    } catch (error) {
                        throw ctx.error('INTERNAL_SERVER_ERROR', {
                            code: 'saml_request_invalid',
                            message:
                                error instanceof Error
                                    ? error.message
                                    : 'SAML AuthnRequest could not be built',
                        })
                    }
                    await ctx.context.internalAdapter.createVerificationValue({
                        identifier: `sso:saml:request:${provider.providerId}:${requestId}`,
                        value: JSON.stringify({ redirect }),
                        expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
                    })
                    throw ctx.redirect(redirectUrl)
                }
            ),

            /** ACS: POST form-urlencoded SAMLResponse + RelayState; validates then mints the session. */
            samlAcs: createAuthEndpoint(
                '/sso/saml/:providerId/acs',
                {
                    method: 'POST',
                    body: z.object({
                        SAMLResponse: z.string().min(1),
                        RelayState: z.string().min(1).max(2048).optional(),
                    }),
                    metadata: {
                        allowedMediaTypes: [
                            'application/x-www-form-urlencoded',
                            'application/json',
                        ],
                    },
                },
                async (ctx) => {
                    const providerId = ctx.params.providerId
                    const provider = providerFor(providerId)
                    if (provider === null) {
                        return refusalResponse(providerId)
                    }
                    const requestId = ctx.body.RelayState
                    if (requestId === undefined || requestId === '') {
                        throw ctx.error('BAD_REQUEST', {
                            code: 'request_mismatch',
                            message:
                                'SAML ACS request has no RelayState request id',
                        })
                    }
                    const xml = Buffer.from(
                        ctx.body.SAMLResponse,
                        'base64'
                    ).toString('utf8')
                    let assertion
                    try {
                        assertion = validateSamlResponse(xml, provider, {
                            inResponseTo: requestId,
                            acsUrl: acsUrlFor(ctx.context.baseURL, provider),
                            spEntityId:
                                provider.spEntityId ??
                                defaultSamlSpEntityId(provider.providerId),
                        })
                    } catch (error) {
                        if (
                            error instanceof SsoSamlValidationError ||
                            error instanceof SsoSamlAdapterUnavailable
                        ) {
                            throw ctx.error('BAD_REQUEST', {
                                code: error.code,
                                message: error.message,
                            })
                        }
                        throw error
                    }
                    const requestRecord =
                        await ctx.context.internalAdapter.consumeVerificationValue(
                            `sso:saml:request:${provider.providerId}:${requestId}`
                        )
                    if (requestRecord === null) {
                        throw ctx.error('BAD_REQUEST', {
                            code: 'request_mismatch',
                            message:
                                'SAML request id is unknown, already used or expired',
                        })
                    }
                    if (assertion.inResponseTo !== requestId) {
                        throw ctx.error('BAD_REQUEST', {
                            code: 'request_mismatch',
                            message:
                                'SAML response InResponseTo does not match the issued request',
                        })
                    }
                    try {
                        await claimSamlAssertion(ctx.context.internalAdapter, {
                            providerId: provider.providerId,
                            assertionId: assertion.assertionId,
                            expiresAt: assertion.expiresAt,
                        })
                    } catch (error) {
                        if (error instanceof SsoSamlValidationError) {
                            throw ctx.error('BAD_REQUEST', {
                                code: error.code,
                                message: error.message,
                            })
                        }
                        throw error
                    }

                    const claimName = provider.groupClaim ?? 'groups'
                    let mapped: ReturnType<typeof mapSsoProfile>
                    try {
                        mapped = mapSsoProfile(provider, {
                            email: assertion.email,
                            emailVerified: true,
                            name: assertion.name,
                            [claimName]: assertion.groups,
                        })
                    } catch (error) {
                        if (error instanceof SsoSignInRefused) {
                            throw ctx.error('FORBIDDEN', {
                                code: error.code,
                                message: error.message,
                            })
                        }
                        throw error
                    }

                    const existing =
                        await ctx.context.internalAdapter.findUserByEmail(
                            mapped.email,
                            { includeAccounts: true }
                        )
                    const existingUser = existing?.user as SamlUser | undefined
                    if (existingUser?.banned === true) {
                        throw ctx.error('FORBIDDEN', {
                            code: 'user_banned',
                            message: 'This account is disabled.',
                        })
                    }

                    const accountId =
                        assertion.nameId !== ''
                            ? assertion.nameId
                            : mapped.email
                    let user: SamlUser
                    let roleChanged = false
                    if (existing === null || existingUser === undefined) {
                        if (provider.jitProvisioning === false) {
                            throw ctx.error('FORBIDDEN', {
                                code: 'provisioning_disabled',
                                message:
                                    'This identity provider does not create accounts on first sign-in.',
                            })
                        }
                        user = await ctx.context.internalAdapter.createUser(
                            {
                                email: mapped.email,
                                name: mapped.name,
                                emailVerified: mapped.emailVerified,
                                ...(mapped.role === undefined
                                    ? {}
                                    : { role: mapped.role }),
                            },
                            {
                                method: 'sso-saml',
                                sso: {
                                    providerId: provider.providerId,
                                    profile: assertion.attributes,
                                },
                            }
                        )
                        await ctx.context.internalAdapter.createAccount({
                            userId: user.id,
                            accountId,
                            providerId: provider.providerId,
                        })
                        roleChanged =
                            mapped.role !== undefined && mapped.role !== 'user'
                    } else {
                        user = existingUser
                        const updates: Record<string, unknown> = {}
                        if (
                            mapped.role !== undefined &&
                            mapped.role !== user.role
                        ) {
                            updates.role = mapped.role
                            roleChanged = true
                        }
                        if (user.name !== mapped.name)
                            updates.name = mapped.name
                        if (mapped.emailVerified && !user.emailVerified) {
                            updates.emailVerified = true
                        }
                        if (Object.keys(updates).length > 0) {
                            user = await ctx.context.internalAdapter.updateUser(
                                user.id,
                                updates
                            )
                        }
                        const linked = existing.accounts.some(
                            (account) =>
                                account.providerId === provider.providerId
                        )
                        if (!linked) {
                            await ctx.context.internalAdapter.createAccount({
                                userId: user.id,
                                accountId,
                                providerId: provider.providerId,
                            })
                        }
                        if (roleChanged) {
                            // A role change invalidates previously issued sessions, mirroring the user security-change path.
                            await ctx.context.internalAdapter.deleteUserSessions(
                                user.id
                            )
                        }
                    }

                    const session =
                        await ctx.context.internalAdapter.createSession(
                            user.id,
                            false
                        )
                    await setSessionCookie(ctx, {
                        session,
                        user: user as never,
                    })
                    if (options.audit !== undefined) {
                        options.audit.record({
                            action: 'sign-in',
                            actorId: user.id,
                            detail: {
                                method: 'saml',
                                providerId: provider.providerId,
                            },
                        })
                        if (roleChanged) {
                            options.audit.record({
                                action: 'role-change',
                                targetId: user.id,
                                detail: {
                                    source: 'sso-saml',
                                    providerId: provider.providerId,
                                    role: mapped.role,
                                },
                            })
                        }
                    }
                    let redirect = trustedRedirect(ctx, undefined)
                    try {
                        const parsed = JSON.parse(requestRecord.value) as {
                            redirect?: unknown
                        }
                        if (typeof parsed.redirect === 'string') {
                            redirect = trustedRedirect(ctx, parsed.redirect)
                        }
                    } catch {
                        // malformed stored redirect falls back to the trusted default
                    }
                    throw ctx.redirect(redirect)
                }
            ),
        },
    }

    return plugin
}
