import { createPublicKey, verify } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
    AcmeClient,
    AcmeProtocolError,
    probeAcmeDirectory,
} from './acme-client'
import { base64url, generateAcmeAccountKey } from './acme-csr'

const DIRECTORY_URL = 'https://ca.test/directory'
const DIRECTORY = {
    newNonce: 'https://ca.test/new-nonce',
    newAccount: 'https://ca.test/new-account',
    newOrder: 'https://ca.test/new-order',
}
const ACCOUNT_URL = 'https://ca.test/acct/1'
const ORDER_URL = 'https://ca.test/order/1'
const FINALIZE_URL = 'https://ca.test/finalize/1'
const AUTHZ_URL = 'https://ca.test/authz/1'
const CHALLENGE_URL = 'https://ca.test/challenge/1'
const CERT_URL = 'https://ca.test/cert/1'
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'

function json(
    body: unknown,
    status = 200,
    headers: Record<string, string> = {}
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    })
}

function nonceResponse(nonce: string, status = 200): Response {
    return new Response(null, {
        status,
        headers: { 'replay-nonce': nonce },
    })
}

type JwsBody = { protected: string; payload: string; signature: string }

function readJws(init?: RequestInit): {
    readonly jws: JwsBody
    readonly protectedHeader: Record<string, unknown>
    readonly payload: Record<string, unknown> | null
} {
    if (typeof init?.body !== 'string') throw new Error('expected JWS body')
    const jws = JSON.parse(init.body) as JwsBody
    const protectedHeader = JSON.parse(
        Buffer.from(jws.protected, 'base64url').toString('utf8')
    ) as Record<string, unknown>
    const payload =
        jws.payload === ''
            ? null
            : (JSON.parse(
                  Buffer.from(jws.payload, 'base64url').toString('utf8')
              ) as Record<string, unknown>)
    return { jws, protectedHeader, payload }
}

function verifyJws(
    jws: JwsBody,
    protectedHeader: Record<string, unknown>
): boolean {
    const key =
        protectedHeader.jwk !== undefined
            ? createPublicKey({
                  key: protectedHeader.jwk as never,
                  format: 'jwk',
              })
            : undefined
    if (key === undefined) return false
    const raw = Buffer.from(jws.signature, 'base64url')
    return verify(
        'sha256',
        Buffer.from(`${jws.protected}.${jws.payload}`, 'utf8'),
        { key, dsaEncoding: 'ieee-p1363' },
        raw
    )
}

describe('AcmeClient', () => {
    it('runs the full DNS-01 HTTP-01 POST-as-GET sequence with JWS/nonce handling', async () => {
        const { privateKeyPem, publicKeyPem } = generateAcmeAccountKey()
        const nonces: string[] = []
        const urls: string[] = []
        const fetchImpl = vi.fn(
            async (input: string | URL | Request, init?: RequestInit) => {
                const url =
                    typeof input === 'string'
                        ? input
                        : input instanceof URL
                          ? input.toString()
                          : input.url
                urls.push(`${init?.method ?? 'GET'} ${url}`)
                if (url === DIRECTORY_URL) {
                    expect(init?.method).toBe('GET')
                    return json(DIRECTORY)
                }
                if (url === DIRECTORY.newNonce) {
                    expect(init?.method).toBe('HEAD')
                    return nonceResponse('nonce-1')
                }
                if (url === DIRECTORY.newAccount) {
                    const { jws, protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(protectedHeader.alg).toBe('ES256')
                    expect(protectedHeader.url).toBe(DIRECTORY.newAccount)
                    expect(protectedHeader.kid).toBeUndefined()
                    expect(protectedHeader.jwk).toBeDefined()
                    expect(payload).toEqual({
                        termsOfServiceAgreed: true,
                        contact: ['mailto:ops@sebille.net'],
                    })
                    expect(verifyJws(jws, protectedHeader)).toBe(true)
                    // The public key exported from the account key matches the JWK.
                    const jwkKey = createPublicKey({
                        key: protectedHeader.jwk as never,
                        format: 'jwk',
                    })
                    expect(
                        jwkKey
                            .export({ type: 'spki', format: 'pem' })
                            .toString()
                    ).toBe(publicKeyPem)
                    return json({ status: 'valid' }, 201, {
                        location: ACCOUNT_URL,
                        'replay-nonce': 'nonce-2',
                    })
                }
                if (url === DIRECTORY.newOrder) {
                    const { protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(protectedHeader.kid).toBe(ACCOUNT_URL)
                    expect(protectedHeader.jwk).toBeUndefined()
                    expect(payload).toEqual({
                        identifiers: [
                            { type: 'dns', value: 'example.com' },
                            { type: 'dns', value: '*.example.com' },
                        ],
                    })
                    return json(
                        {
                            status: 'pending',
                            authorizations: [AUTHZ_URL],
                            finalize: FINALIZE_URL,
                        },
                        201,
                        {
                            location: ORDER_URL,
                            'replay-nonce': 'nonce-3',
                        }
                    )
                }
                if (url === AUTHZ_URL) {
                    const { protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(protectedHeader.kid).toBe(ACCOUNT_URL)
                    expect(payload).toBeNull()
                    return json(
                        {
                            identifier: { type: 'dns', value: 'example.com' },
                            status: 'pending',
                            challenges: [
                                {
                                    type: 'dns-01',
                                    url: CHALLENGE_URL,
                                    token: 'token-1',
                                    status: 'pending',
                                },
                            ],
                        },
                        200,
                        { 'replay-nonce': 'nonce-4' }
                    )
                }
                if (url === CHALLENGE_URL) {
                    const { protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(protectedHeader.kid).toBe(ACCOUNT_URL)
                    expect(payload).toEqual({})
                    return json({ status: 'processing' }, 200, {
                        'replay-nonce': 'nonce-5',
                    })
                }
                if (url === FINALIZE_URL) {
                    const { protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(protectedHeader.kid).toBe(ACCOUNT_URL)
                    expect(payload).toEqual({
                        csr: base64url(Buffer.from('csr-der')),
                    })
                    return json(
                        { status: 'valid', certificate: CERT_URL },
                        200,
                        { 'replay-nonce': 'nonce-6' }
                    )
                }
                if (url === ORDER_URL) {
                    const { protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(payload).toBeNull()
                    return json(
                        { status: 'valid', certificate: CERT_URL },
                        200,
                        { 'replay-nonce': 'nonce-7' }
                    )
                }
                if (url === CERT_URL) {
                    const { protectedHeader, payload } = readJws(init)
                    nonces.push(String(protectedHeader.nonce))
                    expect(protectedHeader.kid).toBe(ACCOUNT_URL)
                    expect(payload).toBeNull()
                    expect(init?.headers).toEqual(
                        expect.objectContaining({
                            accept: 'application/pem-certificate-chain',
                        })
                    )
                    return new Response(PEM, {
                        status: 200,
                        headers: {
                            'content-type': 'application/pem-certificate-chain',
                            'replay-nonce': 'nonce-8',
                        },
                    })
                }
                throw new Error(`unexpected URL ${url}`)
            }
        )

        const client = new AcmeClient({
            directoryUrl: DIRECTORY_URL,
            accountKeyPem: privateKeyPem,
            fetch: fetchImpl as unknown as typeof fetch,
        })

        const account = await client.ensureAccount({
            existingAccountUrl: null,
            email: 'ops@sebille.net',
        })
        expect(account.accountUrl).toBe(ACCOUNT_URL)

        const order = await client.newOrder(['example.com', '*.example.com'])
        expect(order).toEqual({
            orderUrl: ORDER_URL,
            status: 'pending',
            authorizations: [AUTHZ_URL],
            finalize: FINALIZE_URL,
        })
        const authz = await client.fetchAuthorization(AUTHZ_URL)
        expect(authz.challenges[0]).toMatchObject({
            type: 'dns-01',
            url: CHALLENGE_URL,
            token: 'token-1',
        })
        await client.respondChallenge(CHALLENGE_URL)
        await client.finalizeOrder(FINALIZE_URL, Buffer.from('csr-der'))
        expect(await client.fetchOrder(ORDER_URL)).toEqual({
            status: 'valid',
            certificate: CERT_URL,
        })
        expect(await client.downloadCertificate(CERT_URL)).toBe(PEM)

        expect(nonces).toEqual([
            'nonce-1',
            'nonce-2',
            'nonce-3',
            'nonce-4',
            'nonce-5',
            'nonce-6',
            'nonce-7',
        ])
        expect(urls.filter((line) => line.startsWith('HEAD'))).toHaveLength(1)
    })

    it('replays once with the fresh nonce after an ACME badNonce refusal', async () => {
        const { privateKeyPem } = generateAcmeAccountKey()
        const orderNonces: string[] = []
        const fetchImpl = vi.fn(
            async (input: string | URL | Request, init?: RequestInit) => {
                const url = String(input)
                if (url === DIRECTORY_URL) return json(DIRECTORY)
                if (url === DIRECTORY.newNonce) return nonceResponse('nonce-1')
                if (url === DIRECTORY.newAccount) {
                    return json({ status: 'valid' }, 201, {
                        location: ACCOUNT_URL,
                        'replay-nonce': 'nonce-2',
                    })
                }
                if (url === DIRECTORY.newOrder) {
                    const { protectedHeader } = readJws(init)
                    orderNonces.push(String(protectedHeader.nonce))
                    if (orderNonces.length === 1) {
                        return json(
                            {
                                type: 'urn:ietf:params:acme:error:badNonce',
                                detail: 'stale nonce',
                            },
                            400,
                            { 'replay-nonce': 'nonce-fresh' }
                        )
                    }
                    return json(
                        {
                            status: 'pending',
                            authorizations: [],
                            finalize: FINALIZE_URL,
                        },
                        201,
                        { location: ORDER_URL, 'replay-nonce': 'nonce-3' }
                    )
                }
                throw new Error(`unexpected URL ${url}`)
            }
        )
        const client = new AcmeClient({
            directoryUrl: DIRECTORY_URL,
            accountKeyPem: privateKeyPem,
            fetch: fetchImpl as unknown as typeof fetch,
        })
        await client.ensureAccount({
            existingAccountUrl: null,
            email: 'ops@sebille.net',
        })
        const order = await client.newOrder(['example.com'])
        expect(order.orderUrl).toBe(ORDER_URL)
        expect(orderNonces).toEqual(['nonce-2', 'nonce-fresh'])
    })

    it('maps CA problem+json errors to AcmeProtocolError', async () => {
        const { privateKeyPem } = generateAcmeAccountKey()
        const fetchImpl = vi.fn(async (input: string | URL | Request) => {
            const url = String(input)
            if (url === DIRECTORY_URL) return json(DIRECTORY)
            if (url === DIRECTORY.newNonce) return nonceResponse('nonce-1')
            if (url === DIRECTORY.newAccount) {
                return json(
                    {
                        type: 'urn:example:error',
                        detail: 'account refused',
                    },
                    403,
                    { 'replay-nonce': 'nonce-2' }
                )
            }
            throw new Error(`unexpected URL ${url}`)
        })
        const client = new AcmeClient({
            directoryUrl: DIRECTORY_URL,
            accountKeyPem: privateKeyPem,
            fetch: fetchImpl as unknown as typeof fetch,
        })
        await expect(
            client.ensureAccount({
                existingAccountUrl: null,
                email: 'ops@sebille.net',
            })
        ).rejects.toMatchObject({
            name: 'AcmeProtocolError',
            step: 'newAccount',
            status: 403,
            detail: 'account refused',
            type: 'urn:example:error',
        })
    })

    it('refuses a directory missing RFC 8555 endpoints', async () => {
        const fetchImpl = vi.fn(async () =>
            json({ newNonce: 'https://ca.test/nonce' })
        )
        await expect(
            probeAcmeDirectory(
                DIRECTORY_URL,
                fetchImpl as unknown as typeof fetch
            )
        ).rejects.toBeInstanceOf(AcmeProtocolError)
    })
})
