import { access } from '@deployer/auth/authz/meta'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import z from 'zod/v4'

import {
    scimTokenCreateBody,
    scimTokenSchema,
    ssoProviderCreateBody,
    ssoProviderSchema,
    ssoProviderUpdateBody,
    ssoPublicProviderSchema,
} from './schema'

const providerOps = standard.zod(ssoProviderSchema, 'ssoProvider')

/**
 * The provider catalogue (`settings:read`).
 *
 * The admin screen is the only writer. A save changes the DATABASE row; the auth runtime reads enabled rows at boot, so
 * the response says `restartRequired` rather than pretending the running process re-registered a provider.
 */
export const ssoProviderListContract = providerOps
    .list()
    .path('/sso/providers')
    .input(z.object({}).optional())
    .output(
        z.object({
            items: z.array(ssoProviderSchema),
            /** True when the running auth instance predates the last save. */
            restartRequired: z.boolean(),
        })
    )
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:read',
            reason: 'the provider catalogue is platform settings',
        })
    )
    .build()

export const ssoProviderCreateContract = providerOps
    .create()
    .path('/sso/providers')
    .input((b) => b.body(ssoProviderCreateBody))
    .output(ssoProviderSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'creating an identity provider changes who may sign in',
        })
    )
    .build()

export const ssoProviderUpdateContract = providerOps
    .patch()
    .path('/sso/providers/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(ssoProviderUpdateBody)
    )
    .output(ssoProviderSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'editing an identity provider changes who may sign in',
        })
    )
    .build()

export const ssoProviderRemoveContract = providerOps
    .delete()
    .path('/sso/providers/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'deleting an identity provider changes who may sign in',
        })
    )
    .build()

/**
 * Probe a provider's discovery document before saving it.
 *
 * The identity service is the caller (it owns the SSRF guard and the network policy), so the dashboard can show "issuer,
 * endpoints found" instead of letting an operator discover a typo after their first sign-in attempt.
 */
export const ssoProviderProbeContract = providerOps
    .create()
    .path('/sso/providers/probe')
    .input((b) =>
        b.body(
            z.object({
                discoveryUrl: z.url(),
            })
        )
    )
    .output(
        z.object({
            issuer: z.string(),
            authorizationEndpoint: z.string(),
            tokenEndpoint: z.string(),
            userInfoEndpoint: z.string().nullable(),
            supportsIdToken: z.boolean(),
        })
    )
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'the probe makes an outbound request decided by platform settings',
        })
    )
    .build()

/** Public provider metadata for the sign-in screen. No credential, no endpoint, no secret. */
export const ssoPublicProvidersContract = providerOps
    .list()
    .path('/sso/public/providers')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(ssoPublicProviderSchema) }))
    .tags('SSO')
    .errors(() => [])
    .meta(
        access({
            public: true,
            reason: 'the sign-in screen renders provider buttons before a session exists; the answer carries no client id, endpoint or secret',
        })
    )
    .build()

const tokenOps = standard.zod(scimTokenSchema, 'scimToken')

export const scimTokenListContract = tokenOps
    .list()
    .path('/sso/scim-tokens')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(scimTokenSchema) }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:read',
            reason: 'the token metadata is platform settings',
        })
    )
    .build()

/** Mint a token; the raw value is in the response and NOWHERE else. */
export const scimTokenCreateContract = tokenOps
    .create()
    .path('/sso/scim-tokens')
    .input((b) => b.body(scimTokenCreateBody))
    .output(z.object({ token: z.string(), item: scimTokenSchema }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'a SCIM token provisions and deactivates accounts',
        })
    )
    .build()

export const scimTokenRevokeContract = tokenOps
    .delete()
    .path('/sso/scim-tokens/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'revoking a SCIM token changes automated account provisioning',
        })
    )
    .build()
