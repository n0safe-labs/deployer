/**
 * Pure ACME crypto helpers: EC keys, JWK thumbprints, DNS-01 token digests, PKCS#10 CSR DER
 * construction, and ES256 JWS signatures.
 */
import {
    createHash,
    createPublicKey,
    generateKeyPairSync,
    sign,
} from 'node:crypto'

import { FleetInvalid } from '@/core/fleet.errors'

export type AcmeAccountKeyPair = {
    readonly privateKeyPem: string
    readonly publicKeyPem: string
}

export type AcmeJwk = {
    readonly crv: string
    readonly kty: 'EC'
    readonly x: string
    readonly y: string
}

export function base64url(input: Buffer | Uint8Array | string): string {
    const buffer =
        typeof input === 'string'
            ? Buffer.from(input, 'utf8')
            : Buffer.from(input)
    return buffer.toString('base64url')
}

export function jsonToBase64url(value: unknown): string {
    return base64url(Buffer.from(JSON.stringify(value), 'utf8'))
}

export function generateAcmeAccountKey(): AcmeAccountKeyPair {
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
        namedCurve: 'P-256',
    })
    return {
        privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    }
}

export function generateCertificateKey(): string {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    return privateKey.export({ type: 'pkcs8', format: 'pem' })
}

export function jwkFromPrivateKey(privateKeyPem: string): AcmeJwk {
    const exported = createPublicKey(privateKeyPem).export({ format: 'jwk' })
    if (
        exported.kty !== 'EC' ||
        exported.crv !== 'P-256' ||
        typeof exported.x !== 'string' ||
        typeof exported.y !== 'string'
    ) {
        throw new FleetInvalid({
            reason: 'ACME account key must be a P-256 EC private key',
        })
    }
    return {
        crv: exported.crv,
        kty: 'EC',
        x: exported.x,
        y: exported.y,
    }
}

/** RFC 7638 SHA-256 thumbprint over the canonical `{crv,kty,x,y}` JSON object. */
export function jwkThumbprint(jwk: AcmeJwk): string {
    const canonical = JSON.stringify({
        crv: jwk.crv,
        kty: jwk.kty,
        x: jwk.x,
        y: jwk.y,
    })
    return base64url(createHash('sha256').update(canonical, 'utf8').digest())
}

export function keyAuthorization(token: string, thumbprint: string): string {
    return `${token}.${thumbprint}`
}

export function dns01TxtValue(token: string, thumbprint: string): string {
    return base64url(
        createHash('sha256')
            .update(keyAuthorization(token, thumbprint), 'utf8')
            .digest()
    )
}

/** Minimal DER encoder: definite-length TLV only. */
function derLength(length: number): Buffer {
    if (length < 0)
        throw new FleetInvalid({ reason: 'DER length cannot be negative' })
    if (length < 0x80) return Buffer.from([length])
    const bytes: number[] = []
    let remaining = length
    while (remaining > 0) {
        bytes.unshift(remaining & 0xff)
        remaining = Math.floor(remaining / 256)
    }
    return Buffer.from([0x80 | bytes.length, ...bytes])
}

export function derTlv(tag: number, content: Buffer): Buffer {
    return Buffer.concat([
        Buffer.from([tag]),
        derLength(content.length),
        content,
    ])
}

function derSequence(items: readonly Buffer[]): Buffer {
    return derTlv(0x30, Buffer.concat(items))
}

function derSet(items: readonly Buffer[]): Buffer {
    return derTlv(0x31, Buffer.concat(items))
}

function derInteger(value: number): Buffer {
    if (!Number.isInteger(value) || value < 0) {
        throw new FleetInvalid({
            reason: 'DER integer must be a non-negative whole number',
        })
    }
    if (value === 0) return derTlv(0x02, Buffer.from([0x00]))
    const bytes: number[] = []
    let remaining = value
    while (remaining > 0) {
        bytes.unshift(remaining & 0xff)
        remaining = Math.floor(remaining / 256)
    }
    if ((bytes[0] ?? 0) & 0x80) bytes.unshift(0x00)
    return derTlv(0x02, Buffer.from(bytes))
}

function derOid(oid: string): Buffer {
    const parts = oid.split('.').map((part) => Number(part))
    if (
        parts.length < 2 ||
        parts.some((part) => !Number.isInteger(part) || part < 0) ||
        (parts[0] ?? 0) > 2 ||
        (parts[1] ?? 0) > 39
    ) {
        throw new FleetInvalid({ reason: `Invalid OID '${oid}'` })
    }
    const [first = 0, second = 0] = parts
    const bytes: number[] = [first * 40 + second]
    for (const part of parts.slice(2)) {
        if (part === 0) {
            bytes.push(0)
            continue
        }
        const encoded: number[] = []
        let remaining = part
        while (remaining > 0) {
            encoded.unshift(remaining & 0x7f)
            remaining = Math.floor(remaining / 128)
        }
        for (const [i, byte] of encoded.entries()) {
            bytes.push(byte | (i < encoded.length - 1 ? 0x80 : 0))
        }
    }
    return derTlv(0x06, Buffer.from(bytes))
}

function derOctetString(content: Buffer): Buffer {
    return derTlv(0x04, content)
}

function derBitString(content: Buffer): Buffer {
    return derTlv(0x03, Buffer.concat([Buffer.from([0x00]), content]))
}

function derUtf8String(value: string): Buffer {
    return derTlv(0x0c, Buffer.from(value, 'utf8'))
}

function derContextImplicit(
    number: number,
    constructed: boolean,
    content: Buffer
): Buffer {
    return derTlv((constructed ? 0xa0 : 0x80) | number, content)
}

/** PKCS#10 CertificationRequest DER with CN + SAN extension and ECDSA-with-SHA256 signature. */
export function buildCsrDer(input: {
    readonly domains: readonly string[]
    readonly privateKeyPem: string
}): Buffer {
    const domains = input.domains.map((domain) => domain.trim()).filter(Boolean)
    if (domains.length === 0)
        throw new FleetInvalid({ reason: 'CSR needs at least one DNS name' })
    if (domains.some((domain) => !/^[\x21-\x7e]+$/.test(domain))) {
        throw new FleetInvalid({
            reason: 'CSR DNS names must be printable ASCII',
        })
    }
    const [commonName] = domains
    if (commonName === undefined)
        throw new FleetInvalid({ reason: 'CSR needs a common name' })

    const subject = derSequence([
        derSet([derSequence([derOid('2.5.4.3'), derUtf8String(commonName)])]),
    ])
    const subjectAltName = derSequence(
        domains.map((domain) =>
            derContextImplicit(2, false, Buffer.from(domain, 'ascii'))
        )
    )
    const sanExtension = derSequence([
        derOid('2.5.29.17'),
        derOctetString(subjectAltName),
    ])
    const extensionRequest = derSequence([
        derOid('1.2.840.113549.1.9.14'),
        derSet([derSequence([sanExtension])]),
    ])
    const attributes = derContextImplicit(0, true, extensionRequest)
    const publicKeyDer = Buffer.from(
        createPublicKey(input.privateKeyPem).export({
            type: 'spki',
            format: 'der',
        })
    )
    const requestInfo = derSequence([
        derInteger(0),
        subject,
        publicKeyDer,
        attributes,
    ])
    const signatureAlgorithm = derSequence([derOid('1.2.840.10045.4.3.2')])
    const signature = Buffer.from(
        sign('sha256', requestInfo, input.privateKeyPem)
    )
    return derSequence([
        requestInfo,
        signatureAlgorithm,
        derBitString(signature),
    ])
}

type DerElement = {
    readonly tag: number
    readonly contentStart: number
    readonly contentEnd: number
    readonly end: number
}

function readDerLength(
    bytes: Buffer,
    offset: number
): { readonly length: number; readonly next: number } {
    const first = bytes[offset]
    if (first === undefined)
        throw new FleetInvalid({ reason: 'Truncated DER length' })
    if ((first & 0x80) === 0) return { length: first, next: offset + 1 }
    const count = first & 0x7f
    if (count === 0 || count > 4)
        throw new FleetInvalid({ reason: 'Unsupported DER length' })
    let length = 0
    for (let i = 0; i < count; i++) {
        const byte = bytes[offset + 1 + i]
        if (byte === undefined)
            throw new FleetInvalid({ reason: 'Truncated DER length' })
        length = length * 256 + byte
    }
    return { length, next: offset + 1 + count }
}

function readDerElement(bytes: Buffer, offset: number): DerElement {
    const tag = bytes[offset]
    if (tag === undefined)
        throw new FleetInvalid({ reason: 'Truncated DER element' })
    const { length, next } = readDerLength(bytes, offset + 1)
    const contentStart = next
    const contentEnd = contentStart + length
    if (contentEnd > bytes.length)
        throw new FleetInvalid({ reason: 'Truncated DER content' })
    return { tag, contentStart, contentEnd, end: contentEnd }
}

function positiveIntegerBytes(bytes: Buffer, element: DerElement): Buffer {
    if (element.tag !== 0x02)
        throw new FleetInvalid({ reason: 'Expected DER INTEGER' })
    const value = bytes.subarray(element.contentStart, element.contentEnd)
    if (value.length === 0)
        throw new FleetInvalid({ reason: 'Empty DER INTEGER' })
    let start = 0
    while (start < value.length - 1 && value[start] === 0) start++
    const normalized = value.subarray(start)
    if (normalized.length > 32) {
        throw new FleetInvalid({
            reason: 'ECDSA component is too long for P-256',
        })
    }
    return normalized
}

/** Convert a DER `SEQUENCE { INTEGER r, INTEGER s }` signature to the JWS P1363 `r||s` form. */
export function derToJoseSignature(signatureDer: Buffer): Buffer {
    const outer = readDerElement(signatureDer, 0)
    if (outer.tag !== 0x30 || outer.end !== signatureDer.length) {
        throw new FleetInvalid({ reason: 'Invalid DER ECDSA signature' })
    }
    const rElement = readDerElement(signatureDer, outer.contentStart)
    const sElement = readDerElement(signatureDer, rElement.end)
    if (sElement.end !== outer.contentEnd) {
        throw new FleetInvalid({ reason: 'Invalid DER ECDSA signature' })
    }
    const r = positiveIntegerBytes(signatureDer, rElement)
    const s = positiveIntegerBytes(signatureDer, sElement)
    const raw = Buffer.alloc(64)
    r.copy(raw, 32 - r.length)
    s.copy(raw, 64 - s.length)
    return raw
}

/** Sign a JWS signing input (`protected.payload`) with ES256, returning the raw signature base64url. */
export function es256Sign(signingInput: string, privateKeyPem: string): string {
    const der = Buffer.from(
        sign('sha256', Buffer.from(signingInput, 'utf8'), privateKeyPem)
    )
    return base64url(derToJoseSignature(der))
}
