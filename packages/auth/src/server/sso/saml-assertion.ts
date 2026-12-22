import {
    X509Certificate,
    createHash,
    timingSafeEqual,
    verify,
} from 'node:crypto'

import {
    DEFAULT_SAML_NAME_ID_FORMAT,
    normalizeSamlCertificatePem,
    SAML_ASSERTION_NAMESPACE,
    SAML_DSIG_NAMESPACE,
    SAML_PROTOCOL_NAMESPACE,
    SamlMetadataError,
} from './saml-metadata'
import {
    C14N_EXCLUSIVE,
    C14N_INCLUSIVE,
    attributeValue,
    canonicalizeXml,
    childElements,
    findElementById,
    firstChildElement,
    parseSamlXml,
    SamlXmlError,
    textContent,
} from './saml-xml'

import type { CanonicalizationOptions, SamlXmlElement } from './saml-xml'
import type { SsoProviderConfig } from './types'

export type SamlValidationErrorCode =
    | 'xml_invalid'
    | 'xml_unsafe'
    | 'response_status_failed'
    | 'assertion_missing'
    | 'assertion_multiple'
    | 'encrypted_assertion_unsupported'
    | 'signature_missing'
    | 'signature_invalid'
    | 'signature_algorithm_refused'
    | 'digest_algorithm_refused'
    | 'signature_transform_refused'
    | 'signature_reference_refused'
    | 'signature_structure_invalid'
    | 'certificate_invalid'
    | 'certificate_expired'
    | 'issuer_mismatch'
    | 'audience_mismatch'
    | 'recipient_mismatch'
    | 'destination_mismatch'
    | 'request_mismatch'
    | 'assertion_expired'
    | 'assertion_not_yet_valid'
    | 'subject_confirmation_invalid'
    | 'email_missing'
    | 'config_invalid'
    | 'replay_detected'
    | 'replay_store_unavailable'

export class SsoSamlValidationError extends Error {
    readonly code: SamlValidationErrorCode

    constructor(code: SamlValidationErrorCode, message: string) {
        super(message)
        this.name = 'SsoSamlValidationError'
        this.code = code
    }
}

/**
 * Raised when a valid signature would need XML-DSig canonicalization beyond the safe built-in subset (for example
 * canonical XML with comments). The platform refuses the assertion; installing `xml-crypto` or `@node-saml/node-saml` is
 * the explicit upgrade path, never accepting an unverified assertion.
 */
export class SsoSamlAdapterUnavailable extends Error {
    readonly code = 'sso_saml_adapter_unavailable' as const

    constructor(feature: string) {
        super(
            `SAML signature validation needs ${feature}, which requires the XML-DSig canonicalizer dependency xml-crypto or @node-saml/node-saml; the assertion was refused`
        )
        this.name = 'SsoSamlAdapterUnavailable'
    }
}

export interface ValidatedSamlAssertion {
    readonly assertionId: string
    readonly responseId: string | null
    readonly nameId: string
    readonly email: string
    readonly name: string
    readonly groups: readonly string[]
    readonly attributes: Readonly<Record<string, readonly string[]>>
    readonly issuer: string | null
    readonly inResponseTo: string | null
    readonly sessionIndex: string | null
    readonly expiresAt: Date
}

export interface ValidateSamlResponseOptions {
    /** The AuthnRequest id issued by the login endpoint. Required for SP-initiated flows. */
    readonly inResponseTo?: string | undefined
    /** The SP ACS URL the response must be addressed to (Recipient/Destination). */
    readonly acsUrl?: string | undefined
    /** SP entity id the assertion audience must contain. */
    readonly spEntityId?: string | undefined
    readonly now?: Date | undefined
    readonly clockSkewSeconds?: number | undefined
}

const SUCCESS_STATUS = 'urn:oasis:names:tc:SAML:2.0:status:Success'
const BEARER_CONFIRMATION = 'urn:oasis:names:tc:SAML:2.0:cm:bearer'
const DEFAULT_SKEW_SECONDS = 120
const ENVELOPED_SIGNATURE_TRANSFORM =
    'http://www.w3.org/2000/09/xmldsig#enveloped-signature'
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
const RSA_SHA512 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512'
const DIGEST_SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256'
const DIGEST_SHA384 = 'http://www.w3.org/2001/04/xmldsig-more#sha384'
const DIGEST_SHA512 = 'http://www.w3.org/2001/04/xmlenc#sha512'

function fail(code: SamlValidationErrorCode, message: string): never {
    throw new SsoSamlValidationError(code, message)
}

function is(element: SamlXmlElement, localName: string, ns: string): boolean {
    return element.localName === localName && element.namespaceURI === ns
}

function parseXmlSafe(xml: string): SamlXmlElement {
    try {
        return parseSamlXml(xml, { maxBytes: 256 * 1024, maxDepth: 64 })
    } catch (error) {
        if (error instanceof SamlXmlError) {
            throw new SsoSamlValidationError(
                error.code === 'xml_unsafe' ? 'xml_unsafe' : 'xml_invalid',
                error.message
            )
        }
        throw error
    }
}

function documentRoot(element: SamlXmlElement): SamlXmlElement {
    let current = element
    while (current.parent !== null) current = current.parent
    return current
}

function parseC14nOptions(
    methodElement: SamlXmlElement,
    kind: 'canonicalization' | 'transform'
): CanonicalizationOptions | null {
    const algorithm = attributeValue(methodElement, 'Algorithm')
    if (algorithm === C14N_EXCLUSIVE) {
        const inclusiveNamespacesElement = firstChildElement(
            methodElement,
            'InclusiveNamespaces'
        )
        const prefixList =
            inclusiveNamespacesElement === null
                ? ''
                : (attributeValue(inclusiveNamespacesElement, 'PrefixList') ??
                  '')
        const inclusiveNamespaces = prefixList
            .split(/\s+/)
            .map((entry) => entry.trim())
            .filter((entry) => entry !== '')
        return {
            mode: 'exclusive',
            ...(inclusiveNamespaces.length === 0
                ? {}
                : { inclusiveNamespaces }),
        }
    }
    if (algorithm === C14N_INCLUSIVE) {
        return { mode: 'inclusive' }
    }
    if (kind === 'transform' && algorithm === ENVELOPED_SIGNATURE_TRANSFORM) {
        return null
    }
    if (algorithm === null || algorithm === '') {
        fail('signature_structure_invalid', `${kind} has no Algorithm`)
    }
    if (algorithm === 'http://www.w3.org/2001/10/xml-exc-c14n#WithComments') {
        throw new SsoSamlAdapterUnavailable(
            `canonical XML with comments (${algorithm})`
        )
    }
    if (algorithm.includes('c14n')) {
        throw new SsoSamlAdapterUnavailable(
            `canonicalization algorithm ${algorithm}`
        )
    }
    fail(
        kind === 'canonicalization'
            ? 'signature_structure_invalid'
            : 'signature_transform_refused',
        `unsupported ${kind} algorithm "${algorithm}"`
    )
}

interface ParsedReference {
    readonly uri: string
    readonly transforms: readonly SamlXmlElement[]
    readonly digestAlgorithm: string
    readonly digestValue: string
}

interface ParsedSignature {
    readonly signedInfo: SamlXmlElement
    readonly canonicalizationMethod: SamlXmlElement
    readonly signatureMethod: string
    readonly reference: ParsedReference
    readonly signatureValue: string
}

function parseSignature(signature: SamlXmlElement): ParsedSignature {
    if (!is(signature, 'Signature', SAML_DSIG_NAMESPACE)) {
        fail(
            'signature_structure_invalid',
            'signature element is not ds:Signature'
        )
    }
    const signedInfo = firstChildElement(
        signature,
        'SignedInfo',
        SAML_DSIG_NAMESPACE
    )
    if (signedInfo === null) {
        fail('signature_structure_invalid', 'Signature has no SignedInfo')
    }
    const canonicalizationMethod = firstChildElement(
        signedInfo,
        'CanonicalizationMethod',
        SAML_DSIG_NAMESPACE
    )
    if (canonicalizationMethod === null) {
        fail(
            'signature_structure_invalid',
            'SignedInfo has no CanonicalizationMethod'
        )
    }
    const signatureMethodElement = firstChildElement(
        signedInfo,
        'SignatureMethod',
        SAML_DSIG_NAMESPACE
    )
    const signatureMethod = signatureMethodElement
        ? attributeValue(signatureMethodElement, 'Algorithm')
        : null
    if (signatureMethod === null) {
        fail('signature_structure_invalid', 'SignedInfo has no SignatureMethod')
    }
    if (
        signatureMethod === 'http://www.w3.org/2000/09/xmldsig#rsa-sha1' ||
        signatureMethod.includes('sha1') ||
        signatureMethod.includes('hmac') ||
        signatureMethod.includes('HMAC')
    ) {
        fail(
            'signature_algorithm_refused',
            `SAML signature algorithm "${signatureMethod}" is refused (SHA-1 and MAC signatures are not accepted)`
        )
    }
    if (signatureMethod !== RSA_SHA256 && signatureMethod !== RSA_SHA512) {
        fail(
            'signature_algorithm_refused',
            `unsupported SAML signature algorithm "${signatureMethod}"`
        )
    }
    const references = childElements(
        signedInfo,
        'Reference',
        SAML_DSIG_NAMESPACE
    )
    const referenceElement = references[0]
    if (references.length !== 1 || referenceElement === undefined) {
        fail(
            'signature_reference_refused',
            'a SAML signature must contain exactly one Reference'
        )
    }
    const uri = attributeValue(referenceElement, 'URI') ?? ''
    const transforms = childElements(
        referenceElement,
        'Transforms',
        SAML_DSIG_NAMESPACE
    ).flatMap((transformsElement) =>
        childElements(transformsElement, 'Transform', SAML_DSIG_NAMESPACE)
    )
    const digestMethodElement = firstChildElement(
        referenceElement,
        'DigestMethod',
        SAML_DSIG_NAMESPACE
    )
    const digestAlgorithm = digestMethodElement
        ? attributeValue(digestMethodElement, 'Algorithm')
        : null
    if (digestAlgorithm === null) {
        fail('signature_structure_invalid', 'Reference has no DigestMethod')
    }
    if (
        digestAlgorithm === 'http://www.w3.org/2000/09/xmldsig#sha1' ||
        digestAlgorithm.includes('sha1')
    ) {
        fail(
            'digest_algorithm_refused',
            `SAML digest algorithm "${digestAlgorithm}" is refused`
        )
    }
    if (
        digestAlgorithm !== DIGEST_SHA256 &&
        digestAlgorithm !== DIGEST_SHA384 &&
        digestAlgorithm !== DIGEST_SHA512
    ) {
        fail(
            'digest_algorithm_refused',
            `unsupported SAML digest algorithm "${digestAlgorithm}"`
        )
    }
    const digestValueElement = firstChildElement(
        referenceElement,
        'DigestValue',
        SAML_DSIG_NAMESPACE
    )
    const digestValue = digestValueElement
        ? textContent(digestValueElement).replace(/\s+/g, '')
        : ''
    if (digestValue === '') {
        fail('signature_structure_invalid', 'Reference has no DigestValue')
    }
    const signatureValueElement = firstChildElement(
        signature,
        'SignatureValue',
        SAML_DSIG_NAMESPACE
    )
    const signatureValue = signatureValueElement
        ? textContent(signatureValueElement).replace(/\s+/g, '')
        : ''
    if (signatureValue === '') {
        fail('signature_structure_invalid', 'Signature has no SignatureValue')
    }
    return {
        signedInfo,
        canonicalizationMethod,
        signatureMethod,
        reference: {
            uri,
            transforms,
            digestAlgorithm,
            digestValue,
        },
        signatureValue,
    }
}

function hashForDigestAlgorithm(algorithm: string): string {
    if (algorithm === DIGEST_SHA256) return 'sha256'
    if (algorithm === DIGEST_SHA384) return 'sha384'
    if (algorithm === DIGEST_SHA512) return 'sha512'
    fail(
        'digest_algorithm_refused',
        `unsupported digest algorithm "${algorithm}"`
    )
}

function verifySignatureWithCertificates(input: {
    readonly signature: ParsedSignature
    readonly certificates: readonly string[]
    readonly now: Date
}): void {
    const { signature, certificates, now } = input
    let canonicalSignedInfo: string
    try {
        const options = parseC14nOptions(
            signature.canonicalizationMethod,
            'canonicalization'
        )
        if (options === null) {
            fail(
                'signature_structure_invalid',
                'SignedInfo has no supported CanonicalizationMethod'
            )
        }
        canonicalSignedInfo = canonicalizeXml(signature.signedInfo, options)
    } catch (error) {
        if (error instanceof SsoSamlAdapterUnavailable) throw error
        if (error instanceof SamlXmlError) {
            fail('xml_invalid', error.message)
        }
        throw error
    }
    const signedBytes = Buffer.from(canonicalSignedInfo, 'utf8')
    const signatureBytes = Buffer.from(signature.signatureValue, 'base64')
    if (signatureBytes.length === 0) {
        fail('signature_structure_invalid', 'SignatureValue is not base64')
    }
    const algorithm =
        signature.signatureMethod === RSA_SHA512 ? 'RSA-SHA512' : 'RSA-SHA256'
    let parsedAnyCertificate = false
    let validCertificateSeen = false
    for (const certificatePem of certificates) {
        let certificate: X509Certificate
        try {
            const pem = certificatePem.includes('BEGIN CERTIFICATE')
                ? certificatePem
                : normalizeSamlCertificatePem(certificatePem)
            certificate = new X509Certificate(pem)
        } catch (error) {
            if (error instanceof SamlMetadataError) {
                fail('certificate_invalid', error.message)
            }
            fail('certificate_invalid', 'IdP signing certificate is invalid')
        }
        parsedAnyCertificate = true
        const validFrom = new Date(certificate.validFrom).getTime()
        const validTo = new Date(certificate.validTo).getTime()
        if (
            Number.isFinite(validFrom) &&
            Number.isFinite(validTo) &&
            (now.getTime() < validFrom || now.getTime() > validTo)
        ) {
            continue
        }
        validCertificateSeen = true
        try {
            if (
                verify(
                    algorithm,
                    signedBytes,
                    certificate.publicKey,
                    signatureBytes
                )
            ) {
                return
            }
        } catch {
            // Try the next certificate in the rotation list.
        }
    }
    if (!parsedAnyCertificate) {
        fail('certificate_invalid', 'No IdP signing certificate is configured')
    }
    if (!validCertificateSeen) {
        fail(
            'certificate_expired',
            'No configured IdP signing certificate is valid at this time'
        )
    }
    fail(
        'signature_invalid',
        'SAML signature does not verify with the IdP certificate'
    )
}

function verifyElementSignature(input: {
    readonly signatureElement: SamlXmlElement
    readonly signedElement: SamlXmlElement
    readonly certificates: readonly string[]
    readonly now: Date
}): void {
    const signature = parseSignature(input.signatureElement)
    const { reference } = signature
    let resolved: SamlXmlElement | null
    try {
        if (reference.uri === '') {
            resolved = documentRoot(input.signedElement)
        } else if (reference.uri.startsWith('#')) {
            const id = decodeURIComponent(reference.uri.slice(1))
            resolved = findElementById(documentRoot(input.signedElement), id)
        } else {
            fail(
                'signature_reference_refused',
                'SAML signature must reference an element in this document'
            )
        }
    } catch (error) {
        if (error instanceof SsoSamlValidationError) throw error
        if (error instanceof SamlXmlError) {
            fail('signature_reference_refused', error.message)
        }
        throw error
    }
    if (resolved !== input.signedElement) {
        fail(
            'signature_reference_refused',
            'SAML signature Reference does not point at the assertion or response being validated'
        )
    }

    let envelopeTransform = false
    let transformOptions: CanonicalizationOptions = { mode: 'inclusive' }
    let modeSet = false
    for (const transform of reference.transforms) {
        const algorithm = attributeValue(transform, 'Algorithm')
        if (algorithm === ENVELOPED_SIGNATURE_TRANSFORM) {
            envelopeTransform = true
            continue
        }
        const options = parseC14nOptions(transform, 'transform')
        if (options !== null) {
            if (modeSet) {
                fail(
                    'signature_transform_refused',
                    'multiple canonicalization transforms are not supported'
                )
            }
            modeSet = true
            transformOptions = {
                mode: options.mode,
                ...(options.inclusiveNamespaces === undefined
                    ? {}
                    : { inclusiveNamespaces: options.inclusiveNamespaces }),
            }
        }
    }

    let digest: Buffer
    try {
        const canonical = canonicalizeXml(input.signedElement, {
            ...transformOptions,
            exclude: envelopeTransform ? input.signatureElement : null,
        })
        digest = createHash(hashForDigestAlgorithm(reference.digestAlgorithm))
            .update(canonical, 'utf8')
            .digest()
    } catch (error) {
        if (error instanceof SsoSamlAdapterUnavailable) throw error
        if (error instanceof SsoSamlValidationError) throw error
        if (error instanceof SamlXmlError) {
            fail('xml_invalid', error.message)
        }
        throw error
    }
    let expectedDigest: Buffer = Buffer.alloc(0)
    try {
        expectedDigest = Buffer.from(reference.digestValue, 'base64')
    } catch {
        fail('signature_structure_invalid', 'DigestValue is not base64')
    }
    if (
        digest.length !== expectedDigest.length ||
        !timingSafeEqual(digest, expectedDigest)
    ) {
        fail(
            'signature_invalid',
            'SAML digest does not match the signed element (the XML was modified)'
        )
    }
    verifySignatureWithCertificates({
        signature,
        certificates: input.certificates,
        now: input.now,
    })
}

function parseDateAttribute(
    element: SamlXmlElement,
    name: string,
    code: SamlValidationErrorCode
): Date | null {
    const raw = attributeValue(element, name)
    if (raw === null || raw.trim() === '') return null
    const parsed = new Date(raw)
    if (Number.isNaN(parsed.getTime())) {
        fail(code, `SAML ${name} is not a valid timestamp`)
    }
    return parsed
}

/**
 * Validate a decoded SAML Response (base64 already decoded by the caller).
 *
 * Every security check happens before returning: XML bounds, response status, exactly one assertion, present/required
 * XML-DSig signatures over the exact assertion/response (no wrapping: Reference must resolve to the signed element and
 * duplicate IDs are refused), SHA-1/HMAC refusal, time conditions with clock skew, Audience, Recipient/Destination and
 * InResponseTo. Replay reservation and session creation are the caller's next steps.
 */
export function validateSamlResponse(
    xml: string,
    provider: SsoProviderConfig,
    options: ValidateSamlResponseOptions = {}
): ValidatedSamlAssertion {
    const now = options.now ?? new Date()
    const skewMs = (options.clockSkewSeconds ?? DEFAULT_SKEW_SECONDS) * 1000
    const expectedSpEntityId = options.spEntityId ?? provider.spEntityId
    const expectedAcsUrl = options.acsUrl ?? provider.acsUrl
    if (expectedSpEntityId === undefined || expectedSpEntityId.trim() === '') {
        fail('config_invalid', 'SAML SP entity id is not configured')
    }
    if (expectedAcsUrl === undefined || expectedAcsUrl.trim() === '') {
        fail('config_invalid', 'SAML ACS URL is not configured')
    }
    let certificates: string[]
    try {
        certificates = collectIdpCertificates(provider)
    } catch (error) {
        fail(
            'certificate_invalid',
            error instanceof Error
                ? error.message
                : 'SAML IdP signing certificate is invalid'
        )
    }
    if (certificates.length === 0) {
        fail('config_invalid', 'SAML IdP signing certificate is not configured')
    }
    const wantAssertionsSigned = provider.wantAssertionsSigned ?? true
    const wantResponseSigned = provider.wantResponseSigned ?? false
    if (!wantAssertionsSigned && !wantResponseSigned) {
        fail(
            'config_invalid',
            'SAML provider must require a signed assertion or a signed response'
        )
    }

    const response = parseXmlSafe(xml)
    if (!is(response, 'Response', SAML_PROTOCOL_NAMESPACE)) {
        fail('response_status_failed', 'SAML document is not a Response')
    }
    const status = firstChildElement(
        response,
        'Status',
        SAML_PROTOCOL_NAMESPACE
    )
    const statusCode = status
        ? firstChildElement(status, 'StatusCode', SAML_PROTOCOL_NAMESPACE)
        : null
    if (
        statusCode === null ||
        attributeValue(statusCode, 'Value') !== SUCCESS_STATUS
    ) {
        fail('response_status_failed', 'SAML response status is not Success')
    }
    if (
        firstChildElement(
            response,
            'EncryptedAssertion',
            SAML_ASSERTION_NAMESPACE
        ) !== null
    ) {
        fail(
            'encrypted_assertion_unsupported',
            'Encrypted SAML assertions are not supported'
        )
    }
    const assertions = childElements(
        response,
        'Assertion',
        SAML_ASSERTION_NAMESPACE
    )
    const assertion = assertions[0]
    if (assertion === undefined) {
        fail('assertion_missing', 'SAML response contains no assertion')
    }
    if (assertions.length !== 1) {
        fail(
            'assertion_multiple',
            'SAML response must contain exactly one assertion'
        )
    }
    const assertionId = attributeValue(assertion, 'ID')
    if (assertionId === null || assertionId.trim() === '') {
        fail('signature_structure_invalid', 'SAML assertion has no ID')
    }
    const responseSignature = firstChildElement(
        response,
        'Signature',
        SAML_DSIG_NAMESPACE
    )
    const assertionSignature = firstChildElement(
        assertion,
        'Signature',
        SAML_DSIG_NAMESPACE
    )
    if (wantResponseSigned && responseSignature === null) {
        fail('signature_missing', 'SAML response is not signed')
    }
    if (wantAssertionsSigned && assertionSignature === null) {
        fail('signature_missing', 'SAML assertion is not signed')
    }
    if (responseSignature !== null) {
        verifyElementSignature({
            signatureElement: responseSignature,
            signedElement: response,
            certificates,
            now,
        })
    }
    if (assertionSignature !== null) {
        verifyElementSignature({
            signatureElement: assertionSignature,
            signedElement: assertion,
            certificates,
            now,
        })
    }

    const responseInResponseTo = attributeValue(response, 'InResponseTo')
    if (options.inResponseTo !== undefined) {
        if (
            responseInResponseTo === null ||
            responseInResponseTo !== options.inResponseTo
        ) {
            fail(
                'request_mismatch',
                'SAML response InResponseTo does not match the issued request'
            )
        }
    }
    const destination = attributeValue(response, 'Destination')
    if (destination !== null && destination !== expectedAcsUrl) {
        fail(
            'destination_mismatch',
            'SAML response Destination does not match the SP ACS URL'
        )
    }
    const responseIssuerElement = firstChildElement(
        response,
        'Issuer',
        SAML_ASSERTION_NAMESPACE
    )
    const responseIssuer =
        responseIssuerElement === null
            ? null
            : textContent(responseIssuerElement).trim() || null
    if (
        provider.idpEntityId !== undefined &&
        provider.idpEntityId !== '' &&
        responseIssuer !== null &&
        responseIssuer !== provider.idpEntityId
    ) {
        fail(
            'issuer_mismatch',
            'SAML response Issuer does not match the IdP entity id'
        )
    }
    const assertionIssuerElement = firstChildElement(
        assertion,
        'Issuer',
        SAML_ASSERTION_NAMESPACE
    )
    const assertionIssuer =
        assertionIssuerElement === null
            ? null
            : textContent(assertionIssuerElement).trim() || null
    if (
        provider.idpEntityId !== undefined &&
        provider.idpEntityId !== '' &&
        assertionIssuer !== null &&
        assertionIssuer !== provider.idpEntityId
    ) {
        fail(
            'issuer_mismatch',
            'SAML assertion Issuer does not match the IdP entity id'
        )
    }
    const assertionVersion = attributeValue(assertion, 'Version')
    if (assertionVersion !== null && assertionVersion !== '2.0') {
        fail('assertion_missing', 'only SAML 2.0 assertions are supported')
    }

    const subject = firstChildElement(
        assertion,
        'Subject',
        SAML_ASSERTION_NAMESPACE
    )
    if (subject === null) {
        fail('subject_confirmation_invalid', 'SAML assertion has no Subject')
    }
    const nameIdElement = firstChildElement(
        subject,
        'NameID',
        SAML_ASSERTION_NAMESPACE
    )
    const nameId =
        nameIdElement === null ? '' : textContent(nameIdElement).trim()
    const confirmations = childElements(
        subject,
        'SubjectConfirmation',
        SAML_ASSERTION_NAMESPACE
    )
    const bearerConfirmation =
        confirmations.find(
            (confirmation) =>
                (attributeValue(confirmation, 'Method') ??
                    BEARER_CONFIRMATION) === BEARER_CONFIRMATION
        ) ?? null
    if (bearerConfirmation === null) {
        fail(
            'subject_confirmation_invalid',
            'SAML assertion has no bearer SubjectConfirmation'
        )
    }
    if (
        (attributeValue(bearerConfirmation, 'Method') ??
            BEARER_CONFIRMATION) !== BEARER_CONFIRMATION
    ) {
        fail(
            'subject_confirmation_invalid',
            'SAML SubjectConfirmation method is not bearer'
        )
    }
    const confirmationData = firstChildElement(
        bearerConfirmation,
        'SubjectConfirmationData',
        SAML_ASSERTION_NAMESPACE
    )
    if (confirmationData === null) {
        fail(
            'subject_confirmation_invalid',
            'SAML SubjectConfirmation has no SubjectConfirmationData'
        )
    }
    const recipient = attributeValue(confirmationData, 'Recipient')
    if (recipient === null || recipient !== expectedAcsUrl) {
        fail(
            'recipient_mismatch',
            'SAML assertion Recipient does not match the SP ACS URL'
        )
    }
    const confirmationInResponseTo = attributeValue(
        confirmationData,
        'InResponseTo'
    )
    if (options.inResponseTo !== undefined) {
        if (
            confirmationInResponseTo === null ||
            confirmationInResponseTo !== options.inResponseTo
        ) {
            fail(
                'request_mismatch',
                'SAML SubjectConfirmationData InResponseTo does not match the issued request'
            )
        }
    }
    const confirmationNotBefore = parseDateAttribute(
        confirmationData,
        'NotBefore',
        'subject_confirmation_invalid'
    )
    const confirmationNotOnOrAfter = parseDateAttribute(
        confirmationData,
        'NotOnOrAfter',
        'subject_confirmation_invalid'
    )
    if (
        confirmationNotBefore !== null &&
        now.getTime() + skewMs < confirmationNotBefore.getTime()
    ) {
        fail('assertion_not_yet_valid', 'SAML assertion is not yet valid')
    }
    if (
        confirmationNotOnOrAfter !== null &&
        now.getTime() - skewMs >= confirmationNotOnOrAfter.getTime()
    ) {
        fail('assertion_expired', 'SAML assertion has expired')
    }

    const conditions = firstChildElement(
        assertion,
        'Conditions',
        SAML_ASSERTION_NAMESPACE
    )
    if (conditions === null) {
        fail('assertion_missing', 'SAML assertion has no Conditions')
    }
    const notBefore = parseDateAttribute(
        conditions,
        'NotBefore',
        'assertion_not_yet_valid'
    )
    const notOnOrAfter = parseDateAttribute(
        conditions,
        'NotOnOrAfter',
        'assertion_expired'
    )
    if (notBefore !== null && now.getTime() + skewMs < notBefore.getTime()) {
        fail('assertion_not_yet_valid', 'SAML assertion is not yet valid')
    }
    if (
        notOnOrAfter !== null &&
        now.getTime() - skewMs >= notOnOrAfter.getTime()
    ) {
        fail('assertion_expired', 'SAML assertion has expired')
    }
    const audiences = childElements(
        conditions,
        'AudienceRestriction',
        SAML_ASSERTION_NAMESPACE
    ).flatMap((restriction) =>
        childElements(restriction, 'Audience', SAML_ASSERTION_NAMESPACE).map(
            (audience) => textContent(audience).trim()
        )
    )
    if (!audiences.includes(expectedSpEntityId)) {
        fail(
            'audience_mismatch',
            'SAML assertion Audience does not include the SP entity id'
        )
    }

    const attributes: Record<string, string[]> = {}
    for (const statement of childElements(
        assertion,
        'AttributeStatement',
        SAML_ASSERTION_NAMESPACE
    )) {
        for (const attribute of childElements(
            statement,
            'Attribute',
            SAML_ASSERTION_NAMESPACE
        )) {
            const name = attributeValue(attribute, 'Name')
            if (name === null || name.trim() === '') continue
            const values = childElements(
                attribute,
                'AttributeValue',
                SAML_ASSERTION_NAMESPACE
            )
                .map((value) => textContent(value).trim())
                .filter((value) => value !== '')
            attributes[name] = [...(attributes[name] ?? []), ...values]
        }
    }
    const mapping = provider.attributeMapping ?? {}
    const emailAttribute = mapping.email
    const emailRaw =
        (emailAttribute !== undefined
            ? attributes[emailAttribute]?.[0]
            : undefined) ??
        (nameId.includes('@') ? nameId : undefined) ??
        attributes.email?.[0] ??
        attributes['urn:oid:0.9.2342.19200300.100.1.3']?.[0] ??
        ''
    const email = emailRaw.trim().toLowerCase()
    if (email === '' || !email.includes('@')) {
        fail('email_missing', 'SAML assertion did not provide an email address')
    }
    const nameAttribute = mapping.name
    const nameRaw =
        (nameAttribute !== undefined
            ? attributes[nameAttribute]?.[0]
            : undefined) ??
        attributes.displayName?.[0] ??
        attributes.name?.[0] ??
        attributes[
            'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'
        ]?.[0] ??
        ''
    const name =
        nameRaw.trim() !== ''
            ? nameRaw.trim()
            : email.slice(0, email.indexOf('@'))
    const groupsAttribute = mapping.groups ?? provider.groupClaim ?? 'groups'
    const groups = attributes[groupsAttribute] ?? []

    const authnStatement = firstChildElement(
        assertion,
        'AuthnStatement',
        SAML_ASSERTION_NAMESPACE
    )
    const sessionIndex =
        authnStatement === null
            ? null
            : attributeValue(authnStatement, 'SessionIndex')
    const expiryCandidates = [notOnOrAfter, confirmationNotOnOrAfter].filter(
        (value): value is Date => value !== null
    )
    const expiresAt =
        expiryCandidates.length > 0
            ? new Date(
                  Math.min(...expiryCandidates.map((date) => date.getTime()))
              )
            : new Date(now.getTime() + 5 * 60 * 1000)

    return {
        assertionId,
        responseId: attributeValue(response, 'ID'),
        nameId,
        email,
        name,
        groups,
        attributes,
        issuer: assertionIssuer ?? responseIssuer,
        inResponseTo: responseInResponseTo,
        sessionIndex,
        expiresAt,
    }
}

export function collectIdpCertificates(provider: SsoProviderConfig): string[] {
    const certificates: string[] = []
    const add = (value: string | undefined): void => {
        if (value === undefined || value.trim() === '') return
        const normalized = value.includes('BEGIN CERTIFICATE')
            ? value
            : normalizeSamlCertificatePem(value)
        if (!certificates.includes(normalized)) certificates.push(normalized)
    }
    add(provider.idpCertificatePem)
    for (const certificate of provider.idpCertificates ?? []) add(certificate)
    return certificates
}

export interface SamlReplayStore {
    reserveVerificationValue(input: {
        readonly identifier: string
        readonly value: string
        readonly expiresAt: Date
    }): Promise<boolean>
}

/**
 * Claim an assertion id in the persistent verification store.
 *
 * Uses Better Auth's atomic first-writer-wins reservation (`reserveVerificationValue`). A replay or an unavailable
 * store refuses the sign-in before any session exists.
 */
export async function claimSamlAssertion(
    store: Partial<SamlReplayStore> | null | undefined,
    input: {
        readonly providerId: string
        readonly assertionId: string
        readonly expiresAt: Date
    }
): Promise<void> {
    if (
        store === null ||
        store === undefined ||
        typeof store.reserveVerificationValue !== 'function'
    ) {
        fail(
            'replay_store_unavailable',
            'the auth adapter cannot record SAML assertion replay protection'
        )
    }
    let reserved: boolean
    try {
        reserved = await store.reserveVerificationValue({
            identifier: `sso:saml:assertion:${input.providerId}:${input.assertionId}`,
            value: 'used',
            expiresAt: input.expiresAt,
        })
    } catch {
        fail(
            'replay_store_unavailable',
            'the auth adapter failed to record SAML assertion replay protection'
        )
    }
    if (!reserved) {
        fail('replay_detected', 'SAML assertion has already been used')
    }
}

export function samlNameIdFormat(provider: SsoProviderConfig): string {
    return provider.nameIdFormat ?? DEFAULT_SAML_NAME_ID_FORMAT
}
