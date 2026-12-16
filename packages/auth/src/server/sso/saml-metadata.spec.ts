import { describe, expect, it } from 'vitest'

import {
    buildSamlAuthnRequest,
    buildSamlRedirectUrl,
    buildSpMetadata,
    normalizeSamlCertificatePem,
    parseSamlMetadata,
    SamlMetadataError,
} from './saml-metadata'
import {
    certificateBody,
    TEST_IDP_CERT_1,
    TEST_IDP_CERT_2,
    TEST_IDP_KEY_1,
} from './saml-test-fixtures'

const METADATA = `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://idp.acme.test">
  <md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing">
      <ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certificateBody(TEST_IDP_CERT_1)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>
    </md:KeyDescriptor>
    <md:KeyDescriptor use="encryption">
      <ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certificateBody(TEST_IDP_CERT_2)}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>
    </md:KeyDescriptor>
    <md:NameIDFormat>urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress</md:NameIDFormat>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="https://idp.acme.test/sso/post"/>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.acme.test/sso/redirect"/>
    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.acme.test/slo"/>
  </md:IDPSSODescriptor>
</md:EntityDescriptor>`

describe('parseSamlMetadata', () => {
    it('extracts entity id, redirect SSO URL, SLO URL, signing certs and NameID formats', () => {
        const metadata = parseSamlMetadata(METADATA)
        expect(metadata.entityId).toBe('https://idp.acme.test')
        expect(metadata.ssoUrl).toBe('https://idp.acme.test/sso/redirect')
        expect(metadata.sloUrl).toBe('https://idp.acme.test/slo')
        expect(metadata.certificates).toEqual([TEST_IDP_CERT_1])
        expect(metadata.nameIdFormats).toEqual([
            'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
        ])
    })

    it('refuses DTDs/entities in metadata XML', () => {
        expect(() =>
            parseSamlMetadata(`<!DOCTYPE x [<!ENTITY e "boom">]>${METADATA}`)
        ).toThrow(SamlMetadataError)
    })

    it('refuses metadata without an IdP SSO service', () => {
        expect(() =>
            parseSamlMetadata(
                METADATA.replace(/<md:SingleSignOnService[^>]*\/>/g, '')
            )
        ).toThrow(SamlMetadataError)
    })

    it('normalizes bare base64 certificates and refuses malformed ones', () => {
        const pem = normalizeSamlCertificatePem(
            certificateBody(TEST_IDP_CERT_1)
        )
        expect(pem).toContain('BEGIN CERTIFICATE')
        expect(() => normalizeSamlCertificatePem('not-a-cert')).toThrow(
            SamlMetadataError
        )
    })
})

describe('SP metadata and AuthnRequest builders', () => {
    it('builds SP metadata with entity id, NameID format and ACS', () => {
        const xml = buildSpMetadata({
            entityId: 'urn:deployer:sso:sp:acme',
            acsUrl: 'https://api.acme.test/api/auth/sso/saml/acme/acs',
        })
        expect(xml).toContain('entityID="urn:deployer:sso:sp:acme"')
        expect(xml).toContain(
            'Location="https://api.acme.test/api/auth/sso/saml/acme/acs"'
        )
        expect(xml).toContain(
            'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress'
        )
        expect(xml).toContain(
            'Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"'
        )
    })

    it('builds an AuthnRequest and redirect URL with deflated request', () => {
        const request = buildSamlAuthnRequest({
            requestId: '_req123',
            issueInstant: new Date('2026-12-15T00:00:00Z'),
            destination: 'https://idp.acme.test/sso',
            acsUrl: 'https://api.acme.test/api/auth/sso/saml/acme/acs',
            spEntityId: 'urn:deployer:sso:sp:acme',
        })
        expect(request).toContain('ID="_req123"')
        expect(request).toContain('Destination="https://idp.acme.test/sso"')
        expect(request).toContain(
            'AssertionConsumerServiceURL="https://api.acme.test/api/auth/sso/saml/acme/acs"'
        )
        const url = new URL(
            buildSamlRedirectUrl({
                idpSsoUrl: 'https://idp.acme.test/sso',
                requestXml: request,
                relayState: '_req123',
            })
        )
        expect(url.searchParams.get('RelayState')).toBe('_req123')
        expect(url.searchParams.get('SAMLRequest')).toBeTruthy()
        expect(url.searchParams.get('SigAlg')).toBeNull()
    })

    it('signs the redirect query when an SP private key is supplied', () => {
        const url = new URL(
            buildSamlRedirectUrl({
                idpSsoUrl: 'https://idp.acme.test/sso',
                requestXml: '<samlp:AuthnRequest/>',
                relayState: '_req1',
                spPrivateKey: TEST_IDP_KEY_1,
            })
        )
        expect(url.searchParams.get('SigAlg')).toContain('rsa-sha256')
        expect(url.searchParams.get('Signature')).toBeTruthy()
    })
})
