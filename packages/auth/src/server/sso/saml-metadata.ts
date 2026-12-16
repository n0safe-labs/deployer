import { X509Certificate, sign } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'

import {
    attributeValue,
    childElements,
    firstChildElement,
    descendants,
    parseSamlXml,
    SamlXmlError,
    textContent,
} from './saml-xml'

import type { SamlXmlElement } from './saml-xml'

export const SAML_ASSERTION_NAMESPACE = 'urn:oasis:names:tc:SAML:2.0:assertion'
export const SAML_PROTOCOL_NAMESPACE = 'urn:oasis:names:tc:SAML:2.0:protocol'
export const SAML_METADATA_NAMESPACE = 'urn:oasis:names:tc:SAML:2.0:metadata'
export const SAML_DSIG_NAMESPACE = 'http://www.w3.org/2000/09/xmldsig#'
export const SAML_BINDING_REDIRECT =
    'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect'
export const SAML_BINDING_POST =
    'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST'

export const DEFAULT_SAML_NAME_ID_FORMAT =
    'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress'

export type SamlMetadataErrorCode =
    'metadata_invalid' | 'metadata_unsafe' | 'certificate_invalid'

export class SamlMetadataError extends Error {
    readonly code: SamlMetadataErrorCode

    constructor(code: SamlMetadataErrorCode, message: string) {
        super(message)
        this.name = 'SamlMetadataError'
        this.code = code
    }
}

/** One IdP metadata document, reduced to the fields the provider editor and auth runtime need. */
export interface SamlIdpMetadata {
    readonly entityId: string
    readonly ssoUrl: string
    readonly sloUrl: string | null
    readonly certificates: readonly string[]
    readonly nameIdFormats: readonly string[]
}

function xmlError(error: unknown): never {
    if (error instanceof SamlMetadataError) throw error
    if (error instanceof SamlXmlError) {
        throw new SamlMetadataError(
            error.code === 'xml_unsafe'
                ? 'metadata_unsafe'
                : 'metadata_invalid',
            error.message
        )
    }
    throw new SamlMetadataError(
        'metadata_invalid',
        error instanceof Error
            ? error.message
            : 'SAML metadata could not be parsed'
    )
}

/** Accept a bare base64 certificate or an existing PEM block and return a valid PEM block. */
export function normalizeSamlCertificatePem(raw: string): string {
    const trimmed = raw.trim()
    if (trimmed === '') {
        throw new SamlMetadataError(
            'certificate_invalid',
            'an IdP signing certificate is empty'
        )
    }
    let pem: string
    if (trimmed.includes('BEGIN CERTIFICATE')) {
        pem = trimmed
    } else {
        const body = trimmed.replace(/\s+/g, '')
        if (!/^[A-Za-z0-9+/=]+$/.test(body)) {
            throw new SamlMetadataError(
                'certificate_invalid',
                'the IdP certificate is not valid PEM or base64'
            )
        }
        const lines = body.match(/.{1,64}/g) ?? []
        pem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`
    }
    try {
        // Parse now so a malformed certificate is refused at save/probe time, not at sign-in.
        new X509Certificate(pem)
    } catch {
        throw new SamlMetadataError(
            'certificate_invalid',
            'the IdP signing certificate is not a valid X.509 certificate'
        )
    }
    return pem
}

function pickSigningCertificates(entity: SamlXmlElement): string[] {
    const certificates: string[] = []
    for (const keyDescriptor of childElements(entity, 'KeyDescriptor')) {
        const use = attributeValue(keyDescriptor, 'use')
        if (use !== null && use !== 'signing') continue
        for (const certificate of descendants(
            keyDescriptor,
            'X509Certificate'
        )) {
            const normalized = normalizeSamlCertificatePem(
                textContent(certificate)
            )
            if (!certificates.includes(normalized))
                certificates.push(normalized)
            if (certificates.length >= 10) return certificates
        }
    }
    return certificates
}

/** Parse an IdP metadata XML document (`EntityDescriptor`/`EntitiesDescriptor`). DTDs/entities are refused. */
export function parseSamlMetadata(xml: string): SamlIdpMetadata {
    let root: SamlXmlElement
    try {
        root = parseSamlXml(xml, { maxBytes: 256 * 1024, maxDepth: 48 })
    } catch (error) {
        xmlError(error)
    }
    const candidates =
        root.localName === 'EntityDescriptor'
            ? [root]
            : descendants(root, 'EntityDescriptor')
    const entity = candidates.find(
        (candidate) => childElements(candidate, 'IDPSSODescriptor').length > 0
    )
    if (entity === undefined) {
        throw new SamlMetadataError(
            'metadata_invalid',
            'SAML metadata has no EntityDescriptor with an IDPSSODescriptor'
        )
    }
    const entityId = attributeValue(entity, 'entityID')
    if (entityId === null || entityId.trim() === '') {
        throw new SamlMetadataError(
            'metadata_invalid',
            'SAML metadata EntityDescriptor has no entityID'
        )
    }
    const idp = firstChildElement(entity, 'IDPSSODescriptor')
    if (idp === null) {
        throw new SamlMetadataError(
            'metadata_invalid',
            'SAML metadata has no IDPSSODescriptor'
        )
    }
    const ssoServices = childElements(idp, 'SingleSignOnService')
    const locate = (binding: string): string | null => {
        for (const service of ssoServices) {
            if (attributeValue(service, 'Binding') !== binding) continue
            const location = attributeValue(service, 'Location')
            if (location !== null && location.trim() !== '')
                return location.trim()
        }
        return null
    }
    const ssoUrl =
        locate(SAML_BINDING_REDIRECT) ??
        locate(SAML_BINDING_POST) ??
        childElements(idp, 'SingleSignOnService')
            .map((service) => attributeValue(service, 'Location'))
            .find(
                (location): location is string =>
                    location !== null && location !== ''
            ) ??
        null
    if (ssoUrl === null) {
        throw new SamlMetadataError(
            'metadata_invalid',
            'SAML metadata has no SingleSignOnService Location'
        )
    }
    const sloUrl =
        childElements(idp, 'SingleLogoutService')
            .map((service) => attributeValue(service, 'Location'))
            .find(
                (location): location is string =>
                    location !== null && location.trim() !== ''
            ) ?? null
    const certificates = pickSigningCertificates(idp)
    const nameIdFormats = childElements(idp, 'NameIDFormat')
        .map((format) => textContent(format).trim())
        .filter((format) => format !== '')
    return {
        entityId: entityId.trim(),
        ssoUrl,
        sloUrl,
        certificates,
        nameIdFormats,
    }
}

function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
}

/** Build the SP metadata document served at `/sso/saml/:providerId/metadata`. */
export function buildSpMetadata(input: {
    readonly entityId: string
    readonly acsUrl: string
    readonly nameIdFormat?: string | undefined
}): string {
    const nameIdFormat = input.nameIdFormat ?? DEFAULT_SAML_NAME_ID_FORMAT
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<md:EntityDescriptor xmlns:md="${SAML_METADATA_NAMESPACE}" entityID="${escapeXml(input.entityId)}">`,
        '<md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">',
        `<md:NameIDFormat>${escapeXml(nameIdFormat)}</md:NameIDFormat>`,
        `<md:AssertionConsumerService Binding="${SAML_BINDING_POST}" Location="${escapeXml(input.acsUrl)}" index="0" isDefault="true"/>`,
        '</md:SPSSODescriptor>',
        '</md:EntityDescriptor>',
    ].join('')
}

/** Build a SAML 2.0 AuthnRequest (HTTP-Redirect binding carries this deflated then base64url encoded). */
export function buildSamlAuthnRequest(input: {
    readonly requestId: string
    readonly issueInstant: Date
    readonly destination: string
    readonly acsUrl: string
    readonly spEntityId: string
    readonly nameIdFormat?: string | undefined
}): string {
    const nameIdFormat = input.nameIdFormat ?? DEFAULT_SAML_NAME_ID_FORMAT
    return [
        `<samlp:AuthnRequest xmlns:samlp="${SAML_PROTOCOL_NAMESPACE}" xmlns:saml="${SAML_ASSERTION_NAMESPACE}"`,
        ` ID="${escapeXml(input.requestId)}" Version="2.0" IssueInstant="${input.issueInstant.toISOString()}"`,
        ` Destination="${escapeXml(input.destination)}" ProtocolBinding="${SAML_BINDING_POST}"`,
        ` AssertionConsumerServiceURL="${escapeXml(input.acsUrl)}">`,
        `<saml:Issuer>${escapeXml(input.spEntityId)}</saml:Issuer>`,
        `<samlp:NameIDPolicy Format="${escapeXml(nameIdFormat)}" AllowCreate="true"/>`,
        '</samlp:AuthnRequest>',
    ].join('')
}

/**
 * Turn an AuthnRequest into its HTTP-Redirect binding URL.
 *
 * When `spPrivateKey` is present the redirect query is signed with RSA-SHA256 over the exact
 * `SAMLRequest=...&RelayState=...&SigAlg=...` byte sequence required by SAML 2.0. The caller decides whether signing is
 * required; this helper never invents a key.
 */
export function buildSamlRedirectUrl(input: {
    readonly idpSsoUrl: string
    readonly requestXml: string
    readonly relayState: string
    readonly spPrivateKey?: string | undefined
}): string {
    const url = new URL(input.idpSsoUrl)
    const compressed = deflateRawSync(Buffer.from(input.requestXml, 'utf8'))
    const params: [string, string][] = [
        ['SAMLRequest', compressed.toString('base64')],
        ['RelayState', input.relayState],
    ]
    if (input.spPrivateKey !== undefined && input.spPrivateKey.trim() !== '') {
        const sigAlg = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
        params.push(['SigAlg', sigAlg])
        const signedPayload = params
            .map(
                ([key, value]) =>
                    `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
            )
            .join('&')
        const signature = sign(
            'RSA-SHA256',
            Buffer.from(signedPayload, 'utf8'),
            input.spPrivateKey
        ).toString('base64')
        params.push(['Signature', signature])
    }
    // URLSearchParams encodes spaces as '+', which SAML redirect signatures do not expect; values here are base64/url
    // safe, and encodeURIComponent matches the signed payload above for every parameter except Signature.
    for (const [key, value] of params) {
        url.searchParams.set(key, value)
    }
    return url.toString()
}
