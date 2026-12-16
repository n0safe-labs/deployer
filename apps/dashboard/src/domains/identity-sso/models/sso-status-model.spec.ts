import { describe, expect, it } from 'vitest'

import {
    attributeMappingOf,
    attributeMappingToText,
    canSubmitSsoForm,
    describeSsoReloadOutcome,
    describeSsoStatus,
    emailDomainsError,
    type SsoFormModel,
} from './sso-status-model'

const baseStatus = {
    revision: 3,
    loadedRevision: 3,
    status: 'current' as const,
    restartRequired: false,
    pendingProviderIds: [] as string[],
    runtimes: [],
    lastError: null,
}

// Test fixture carries only the fields the pure presenter reads; the contract's runtime array is empty above.

const baseForm: SsoFormModel = {
    providerId: 'acme-saml',
    name: 'Acme SAML',
    kind: 'saml',
    metadataUrl: '',
    idpEntityId: 'https://idp.acme.test',
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpSloUrl: '',
    idpCertificatePem:
        '-----BEGIN CERTIFICATE-----abc-----END CERTIFICATE-----',
    idpCertificates: [],
    spEntityId: '',
    nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
    attributeMapping: '',
    signRequests: false,
    spPrivateKey: '',
    wantAssertionsSigned: true,
    wantResponseSigned: false,
    clientId: '',
    clientSecret: '',
    discoveryUrl: '',
    authorizationUrl: '',
    tokenUrl: '',
    userInfoUrl: '',
    emailDomains: '',
    groupClaim: 'groups',
    roleMappings: '',
    defaultRole: '',
    jitProvisioning: true,
    enabled: true,
}

describe('describeSsoStatus', () => {
    it('reports current when revisions and ids agree', () => {
        const view = describeSsoStatus(baseStatus)
        expect(view?.restartRequired).toBe(false)
        expect(view?.label).toBe('Current')
    })

    it('reports pending_restart and names pending provider ids', () => {
        const view = describeSsoStatus({
            ...baseStatus,
            revision: 4,
            loadedRevision: 3,
            status: 'pending_restart',
            restartRequired: true,
            pendingProviderIds: ['acme', 'removed-provider'],
        })
        expect(view?.tone).toBe('motion')
        expect(view?.detail).toContain('acme')
        expect(view?.detail).toContain('removed-provider')
    })

    it('reports reload_failed with the last error', () => {
        const view = describeSsoStatus({
            ...baseStatus,
            status: 'reload_failed',
            restartRequired: true,
            lastError: 'bad certificate',
        })
        expect(view?.tone).toBe('fault')
        expect(view?.lastError).toBe('bad certificate')
    })
})

describe('describeSsoReloadOutcome', () => {
    it('never claims success for pending_restart', () => {
        const view = describeSsoReloadOutcome({
            reloaded: false,
            status: 'pending_restart',
            reason: 'restart_required',
            revision: 5,
            loadedRevision: 4,
            pendingProviderIds: ['acme'],
            runtimes: [],
            lastError: 'restart_required: restart the API',
        })
        expect(view.applied).toBe(false)
        expect(view.title).toBe('Restart required')
        expect(view.body).toContain('restart_required')
    })

    it('reports applied only when reloaded true', () => {
        const view = describeSsoReloadOutcome({
            reloaded: true,
            status: 'loaded',
            reason: null,
            revision: 5,
            loadedRevision: 5,
            pendingProviderIds: [],
            runtimes: [],
            lastError: null,
        })
        expect(view.applied).toBe(true)
        expect(view.title).toBe('Providers reloaded')
    })
})

describe('SAML form model helpers', () => {
    it('parses and renders attribute mappings', () => {
        const mapping = attributeMappingOf('email=mail\nname=displayName\nbad')
        expect(mapping).toEqual({ email: 'mail', name: 'displayName' })
        expect(attributeMappingToText(mapping)).toContain('email=mail')
    })

    it('rejects malformed and duplicate domains client-side', () => {
        expect(emailDomainsError('acme.com, acme.test')).toBeNull()
        expect(emailDomainsError('https://acme.com')).toContain(
            'not a valid domain'
        )
        expect(emailDomainsError('Acme.com')).toContain('lowercase')
        expect(emailDomainsError('acme.com, acme.com')).toContain('duplicated')
    })

    it('accepts SAML explicit fields without client id/secret', () => {
        expect(canSubmitSsoForm(baseForm, false, false)).toBe(true)
        expect(
            canSubmitSsoForm(
                {
                    ...baseForm,
                    idpSsoUrl: '',
                    metadataUrl: 'https://idp.acme.test/metadata',
                },
                false,
                false
            )
        ).toBe(true)
        expect(
            canSubmitSsoForm(
                { ...baseForm, idpCertificatePem: '' },
                false,
                false
            )
        ).toBe(false)
    })
})
