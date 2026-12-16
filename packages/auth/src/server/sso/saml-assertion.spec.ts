import { createHash, sign } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    claimSamlAssertion,
    SsoSamlValidationError,
    validateSamlResponse,
} from './saml-assertion'
import { C14N_EXCLUSIVE, canonicalizeXml, parseSamlXml } from './saml-xml'
import {
    TEST_IDP_CERT_1,
    TEST_IDP_CERT_2,
    TEST_IDP_KEY_1,
    TEST_IDP_KEY_2,
} from './saml-test-fixtures'

import type { SsoProviderConfig } from './types'

// Inside the fixture certificate validity window (cert1: 2026-12-15 18:49 UTC .. 2126-11-21).
const NOW = new Date('2026-12-16T12:00:00Z')
const ACS = 'https://api.acme.test/api/auth/sso/saml/acme/acs'
const SP_ENTITY = 'urn:deployer:sso:sp:acme'
const REQUEST_ID = '_req-1'
const ASSERTION_ID = '_assert-1'

const provider = (
    overrides: Partial<SsoProviderConfig> = {}
): SsoProviderConfig => ({
    providerId: 'acme',
    name: 'Acme SAML',
    kind: 'saml',
    idpEntityId: 'https://idp.acme.test',
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpCertificatePem: TEST_IDP_CERT_1,
    spEntityId: SP_ENTITY,
    acsUrl: ACS,
    wantAssertionsSigned: true,
    wantResponseSigned: false,
    ...overrides,
})

function digestAndSignAssertion(input: {
    assertionId?: string
    requestId?: string
    recipient?: string
    audience?: string
    notBefore?: string
    notOnOrAfter?: string
    destination?: string
    assertionNotBefore?: string
    assertionNotOnOrAfter?: string
    email?: string
    signWithKey?: string
    signAlgorithm?: 'sha256' | 'sha1'
    tamperAfterSigning?: boolean
}): string {
    const assertionId = input.assertionId ?? ASSERTION_ID
    const requestId = input.requestId ?? REQUEST_ID
    const recipient = input.recipient ?? ACS
    const audience = input.audience ?? SP_ENTITY
    const destination = input.destination ?? ACS
    const notBefore = input.notBefore ?? '2026-12-16T11:55:00Z'
    const notOnOrAfter = input.notOnOrAfter ?? '2026-12-16T12:10:00Z'
    const assertionNotBefore = input.assertionNotBefore ?? notBefore
    const assertionNotOnOrAfter = input.assertionNotOnOrAfter ?? notOnOrAfter
    const email = input.email ?? 'jane@acme.test'
    const unsignedAssertion = [
        `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="2026-12-16T11:59:00Z">`,
        '<saml:Issuer>https://idp.acme.test</saml:Issuer>',
        `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress">${email}</saml:NameID>`,
        `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData Recipient="${recipient}" InResponseTo="${requestId}" NotOnOrAfter="${notOnOrAfter}"/></saml:SubjectConfirmation></saml:Subject>`,
        `<saml:Conditions NotBefore="${assertionNotBefore}" NotOnOrAfter="${assertionNotOnOrAfter}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`,
        '<saml:AttributeStatement>',
        '<saml:Attribute Name="groups"><saml:AttributeValue>acme-ops</saml:AttributeValue></saml:Attribute>',
        '</saml:AttributeStatement>',
        '</saml:Assertion>',
    ].join('')

    const assertionElement = parseSamlXml(unsignedAssertion)
    const c14n = canonicalizeXml(assertionElement, { mode: 'exclusive' })
    const digestAlg = input.signAlgorithm === 'sha1' ? 'sha1' : 'sha256'
    const digest = createHash(digestAlg).update(c14n, 'utf8').digest('base64')
    const signatureMethod =
        input.signAlgorithm === 'sha1'
            ? 'http://www.w3.org/2000/09/xmldsig#rsa-sha1'
            : 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
    const digestMethod =
        input.signAlgorithm === 'sha1'
            ? 'http://www.w3.org/2000/09/xmldsig#sha1'
            : 'http://www.w3.org/2001/04/xmlenc#sha256'
    const signedInfo =
        '<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">' +
        `<ds:CanonicalizationMethod Algorithm="${C14N_EXCLUSIVE}"/>` +
        `<ds:SignatureMethod Algorithm="${signatureMethod}"/>` +
        `<ds:Reference URI="#${assertionId}">` +
        `<ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="${C14N_EXCLUSIVE}"/></ds:Transforms>` +
        `<ds:DigestMethod Algorithm="${digestMethod}"/>` +
        `<ds:DigestValue>${digest}</ds:DigestValue>` +
        '</ds:Reference></ds:SignedInfo>'
    const signedInfoElement = parseSamlXml(signedInfo)
    const canonicalSignedInfo = canonicalizeXml(signedInfoElement, {
        mode: 'exclusive',
    })
    const signature = sign(
        input.signAlgorithm === 'sha1' ? 'RSA-SHA1' : 'RSA-SHA256',
        Buffer.from(canonicalSignedInfo, 'utf8'),
        input.signWithKey ?? TEST_IDP_KEY_1
    ).toString('base64')
    const signatureXml = `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${signedInfo}<ds:SignatureValue>${signature}</ds:SignatureValue></ds:Signature>`
    const tampered = input.tamperAfterSigning
        ? unsignedAssertion.replace(email, 'evil@acme.test')
        : unsignedAssertion
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_resp-1" Version="2.0" IssueInstant="2026-12-16T11:59:00Z" Destination="${destination}" InResponseTo="${requestId}">`,
        '<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">https://idp.acme.test</saml:Issuer>',
        '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>',
        tampered.replace('<saml:Issuer>', `${signatureXml}<saml:Issuer>`),
        '</samlp:Response>',
    ].join('')
}

describe('validateSamlResponse', () => {
    it('accepts a properly signed assertion and maps attributes', () => {
        const xml = digestAndSignAssertion({})
        const result = validateSamlResponse(xml, provider(), {
            inResponseTo: REQUEST_ID,
            acsUrl: ACS,
            spEntityId: SP_ENTITY,
            now: NOW,
        })
        expect(result.assertionId).toBe(ASSERTION_ID)
        expect(result.email).toBe('jane@acme.test')
        expect(result.groups).toEqual(['acme-ops'])
    })

    it('refuses a tampered assertion (digest mismatch)', () => {
        const xml = digestAndSignAssertion({ tamperAfterSigning: true })
        expect(() =>
            validateSamlResponse(xml, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(SsoSamlValidationError)
    })

    it('refuses a signature made by the wrong certificate', () => {
        const xml = digestAndSignAssertion({ signWithKey: TEST_IDP_KEY_2 })
        expect(() =>
            validateSamlResponse(xml, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/signature/i)
        const accepted = validateSamlResponse(
            xml,
            provider({
                idpCertificatePem: TEST_IDP_CERT_1,
                idpCertificates: [TEST_IDP_CERT_2],
            }),
            {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            }
        )
        expect(accepted.email).toBe('jane@acme.test')
    })

    it('refuses SHA-1 signature and digest algorithms', () => {
        const xml = digestAndSignAssertion({ signAlgorithm: 'sha1' })
        expect(() =>
            validateSamlResponse(xml, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/refused/i)
    })

    it('refuses expired and not-yet-valid assertions', () => {
        const expired = digestAndSignAssertion({
            notBefore: '2026-12-16T10:00:00Z',
            notOnOrAfter: '2026-12-16T11:00:00Z',
        })
        expect(() =>
            validateSamlResponse(expired, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/expired/i)
        const future = digestAndSignAssertion({
            notBefore: '2026-12-16T13:00:00Z',
            notOnOrAfter: '2026-12-16T14:00:00Z',
        })
        expect(() =>
            validateSamlResponse(future, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/not yet valid/i)
    })

    it('refuses wrong audience, recipient and destination', () => {
        const wrongAudience = digestAndSignAssertion({
            audience: 'https://other-sp.test',
        })
        expect(() =>
            validateSamlResponse(wrongAudience, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/Audience/i)
        const wrongRecipient = digestAndSignAssertion({
            recipient: 'https://evil.test/acs',
        })
        expect(() =>
            validateSamlResponse(wrongRecipient, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/Recipient/i)
        const wrongDestination = digestAndSignAssertion({
            destination: 'https://evil.test/acs',
        })
        expect(() =>
            validateSamlResponse(wrongDestination, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/Destination/i)
    })

    it('refuses a response issued for a different request id', () => {
        const xml = digestAndSignAssertion({ requestId: '_other-request' })
        expect(() =>
            validateSamlResponse(xml, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/InResponseTo/i)
    })

    it('refuses an unsigned assertion when signatures are required', () => {
        const xml = digestAndSignAssertion({}).replace(
            /<ds:Signature[\s\S]*?<\/ds:Signature>/,
            ''
        )
        expect(() =>
            validateSamlResponse(xml, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(/not signed/i)
    })

    it('rejects an XML DTD/entity payload before parsing', () => {
        const xml = `<!DOCTYPE x [<!ENTITY e "boom">]>${digestAndSignAssertion({})}`
        expect(() =>
            validateSamlResponse(xml, provider(), {
                inResponseTo: REQUEST_ID,
                acsUrl: ACS,
                spEntityId: SP_ENTITY,
                now: NOW,
            })
        ).toThrow(SsoSamlValidationError)
    })
})

describe('claimSamlAssertion replay protection', () => {
    it('accepts the first claim and refuses a replay', async () => {
        const used = new Set<string>()
        const store = {
            reserveVerificationValue: (input: {
                identifier: string
                value: string
                expiresAt: Date
            }) => {
                if (used.has(input.identifier)) return Promise.resolve(false)
                used.add(input.identifier)
                return Promise.resolve(true)
            },
        }
        await claimSamlAssertion(store, {
            providerId: 'acme',
            assertionId: ASSERTION_ID,
            expiresAt: new Date(NOW.getTime() + 60_000),
        })
        await expect(
            claimSamlAssertion(store, {
                providerId: 'acme',
                assertionId: ASSERTION_ID,
                expiresAt: new Date(NOW.getTime() + 60_000),
            })
        ).rejects.toThrow(/already been used/i)
    })

    it('fails closed when the adapter cannot reserve', async () => {
        await expect(
            claimSamlAssertion(
                {},
                {
                    providerId: 'acme',
                    assertionId: ASSERTION_ID,
                    expiresAt: NOW,
                }
            )
        ).rejects.toThrow(/replay protection/i)
    })
})
