import { access } from '@deployer/auth/authz/meta'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import z from 'zod/v4'

import {
    scimGroupListQuerySchema,
    scimGroupSchema,
    scimGroupSetRoleBody,
    scimTokenCreateBody,
    scimTokenSchema,
    ssoDomainChallengeCreateBody,
    ssoDomainVerificationSchema,
    ssoDomainVerifyBody,
    ssoProbeResultSchema,
    ssoProviderCreateBody,
    ssoProviderProbeBody,
    ssoProviderSchema,
    ssoProviderUpdateBody,
    ssoPublicProviderSchema,
    ssoReloadResultSchema,
    ssoRuntimeStatusSchema,
} from './schema'

const providerOps = standard.zod(ssoProviderSchema, 'ssoProvider')

/**
 * The provider catalogue (`settings:read`).
 *
 * The admin screen is the only writer. A save changes the DATABASE row; the auth runtime reads enabled rows at boot, so
 * the response carries the persisted runtime status rather than pretending the running process re-registered a provider.
 */
export const ssoProviderListContract = providerOps
    .list()
    .path('/sso/providers')
    .input(z.object({}).optional())
    .output(
        z.object({
            items: z.array(ssoProviderSchema),
            /** True when any running auth runtime is behind the stored catalogue or cannot load it. */
            restartRequired: z.boolean(),
            revision: z.number().int(),
            status: ssoRuntimeStatusSchema,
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
 * Probe a provider before saving it.
 *
 * OIDC/OAuth2 reads the discovery document; SAML reads and parses the IdP metadata XML so the form can populate the
 * IdP entity id, SSO URL and signing certificate without copy/paste errors. Both paths use the service's SSRF guard.
 */
export const ssoProviderProbeContract = providerOps
    .create()
    .path('/sso/providers/probe')
    .input((b) => b.body(ssoProviderProbeBody))
    .output(ssoProbeResultSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'the probe makes an outbound request decided by platform settings',
        })
    )
    .build()

/** Current revision and what every recorded auth runtime loaded. */
export const ssoProviderStatusContract = providerOps
    .list()
    .path('/sso/providers/status')
    .input(z.object({}).optional())
    .output(ssoRuntimeStatusSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:read',
            reason: 'runtime load state is platform settings',
        })
    )
    .build()

/**
 * Try to apply the current provider catalogue without a process restart.
 *
 * The result is a typed union: `pending_restart` with `reason: "restart_required"` means the runtime has no safe
 * hot-swap path and the stored pending state must not be reported as applied.
 */
export const ssoProviderReloadContract = providerOps
    .create()
    .path('/sso/providers/reload')
    .input((b) => b.body(z.object({}).optional()))
    .output(ssoReloadResultSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'reloading providers changes the live sign-in surface',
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

const domainOps = standard.zod(
    ssoDomainVerificationSchema,
    'ssoDomainVerification'
)

/** Email domains with their DNS TXT ownership proof and provider claim. */
export const ssoDomainListContract = domainOps
    .list()
    .path('/sso/domains')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(ssoDomainVerificationSchema) }))
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:read',
            reason: 'domain ownership proof is platform settings',
        })
    )
    .build()

/** Create or refresh the DNS TXT challenge for a domain. */
export const ssoDomainChallengeContract = domainOps
    .create()
    .path('/sso/domains')
    .input((b) => b.body(ssoDomainChallengeCreateBody))
    .output(ssoDomainVerificationSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'proving control of a domain decides who may sign in with it',
        })
    )
    .build()

export const ssoDomainVerifyContract = domainOps
    .create()
    .path('/sso/domains/verify')
    .input((b) => b.body(ssoDomainVerifyBody))
    .output(ssoDomainVerificationSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'verifying a domain changes which providers may route it',
        })
    )
    .build()

export const ssoDomainRemoveContract = domainOps
    .delete()
    .path('/sso/domains/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'removing a domain proof changes which providers may route it',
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

const groupOps = standard.zod(scimGroupSchema, 'scimGroup')

/** SCIM groups and the role each grants, across tenant and legacy platform scopes. */
export const scimGroupListContract = groupOps
    .list()
    .path('/sso/scim-groups')
    .input((b) => b.query(scimGroupListQuerySchema))
    .output(z.object({ items: z.array(scimGroupSchema) }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:read',
            reason: 'SCIM group role mappings are platform settings',
        })
    )
    .build()

/**
 * Change the role a SCIM group grants.
 *
 * An organization-scoped group takes only the organization ladder (`owner`/`admin`/`member`/`viewer`); a legacy
 * platform-scoped group takes an existing platform role. `null` clears the mapping; membership stays.
 */
export const scimGroupSetRoleContract = groupOps
    .patch()
    .path('/sso/scim-groups/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(scimGroupSetRoleBody)
    )
    .output(scimGroupSchema)
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            permission: 'settings:manage',
            reason: 'a SCIM group role mapping grants access to provisioned members',
        })
    )
    .build()
