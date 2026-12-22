import { describe, expect, it, vi } from 'vitest'

import {
    generateAcmeAccountKey,
    generateCertificateKey,
    buildCsrDer,
    base64url,
} from '../reachability/services/certificate-issuance/acme-csr'

import {
    AcmeHttp01FetchTransport,
    AcmeHttp01TransportError,
} from './acme-http01.transport'

const DIRECTORY = 'https://ca.test/directory'

function json(
    body: unknown,
    status = 200,
    headers: Record<string, string> = {}
) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    })
}

function makeFetch() {
    const calls: { url: string; method: string; body: unknown }[] = []
    let nonce = 0
    const fetchImpl = vi.fn((input: string | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        const body =
            typeof init?.body === 'string' ? JSON.parse(init.body) : null
        calls.push({ url, method, body })
        if (url === DIRECTORY) {
            return json({
                newNonce: 'https://ca.test/new-nonce',
                newAccount: 'https://ca.test/new-account',
                newOrder: 'https://ca.test/new-order',
            })
        }
        if (url === 'https://ca.test/new-nonce') {
            nonce += 1
            return new Response(null, {
                status: 200,
                headers: { 'replay-nonce': `nonce-${String(nonce)}` },
            })
        }
        if (url === 'https://ca.test/new-account') {
            const payload = body?.payload
                ? JSON.parse(Buffer.from(body.payload, 'base64url').toString())
                : {}
            if (payload.onlyReturnExisting === true) {
                return json(
                    {
                        type: 'urn:ietf:params:acme:error:accountDoesNotExist',
                        detail: 'No account exists',
                    },
                    400
                )
            }
            return json({ status: 'valid' }, 201, {
                location: 'https://ca.test/acct/1',
                'replay-nonce': 'next-1',
            })
        }
        if (url === 'https://ca.test/new-order') {
            return json(
                {
                    status: 'pending',
                    authorizations: ['https://ca.test/authz/1'],
                    finalize: 'https://ca.test/finalize/1',
                    expires: '2027-01-15T11:00:00.000Z',
                },
                201,
                {
                    location: 'https://ca.test/order/1',
                    'retry-after': '2',
                }
            )
        }
        if (url === 'https://ca.test/authz/1') {
            return json(
                {
                    identifier: { type: 'dns', value: 'example.com' },
                    status: 'pending',
                    challenges: [
                        {
                            type: 'http-01',
                            url: 'https://ca.test/challenge/1',
                            token: 'token-1',
                            status: 'pending',
                        },
                    ],
                },
                200,
                { 'retry-after': '3' }
            )
        }
        if (url === 'https://ca.test/challenge/1') {
            return json({ status: 'processing' }, 200, {
                'retry-after': '4',
            })
        }
        if (url === 'https://ca.test/finalize/1') {
            return json({ status: 'processing' }, 200, {
                'retry-after': '5',
            })
        }
        if (url === 'https://ca.test/order/1') {
            return json(
                {
                    status: 'valid',
                    certificate: 'https://ca.test/cert/1',
                    expires: '2027-01-15T11:00:00.000Z',
                },
                200,
                { 'retry-after': '6' }
            )
        }
        if (url === 'https://ca.test/cert/1') {
            return new Response(
                '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
                { status: 200, headers: { 'retry-after': '7' } }
            )
        }
        return json(
            {
                type: 'urn:ietf:params:acme:error:malformed',
                detail: 'not found',
            },
            404
        )
    })
    return { fetchImpl, calls }
}

describe('AcmeHttp01FetchTransport over injected fetch', () => {
    it('signs ACME requests and surfaces expiry, Retry-After, lookup and certificate download', async () => {
        const account = generateAcmeAccountKey()
        const { fetchImpl, calls } = makeFetch()
        const transport = new AcmeHttp01FetchTransport({
            directoryUrl: DIRECTORY,
            accountKeyPem: account.privateKeyPem,
            fetch: fetchImpl as unknown as typeof fetch,
        })

        const directory = await transport.directory()
        expect(directory.newOrder).toBe('https://ca.test/new-order')
        expect(await transport.lookupAccount('ops@example.com')).toBeNull()
        const registered = await transport.ensureAccount({
            existingAccountUrl: null,
            email: 'ops@example.com',
        })
        expect(registered.accountUrl).toBe('https://ca.test/acct/1')

        const order = await transport.newOrder(['example.com'])
        expect(order).toMatchObject({
            orderUrl: 'https://ca.test/order/1',
            status: 'pending',
            authorizations: ['https://ca.test/authz/1'],
            finalize: 'https://ca.test/finalize/1',
            expiresAt: '2027-01-15T11:00:00.000Z',
            retryAfterSeconds: 2,
        })
        const authz = await transport.fetchAuthorization(
            'https://ca.test/authz/1'
        )
        expect(authz).toMatchObject({
            status: 'pending',
            identifier: { type: 'dns', value: 'example.com' },
            retryAfterSeconds: 3,
        })
        expect(authz.challenges[0]).toMatchObject({
            type: 'http-01',
            url: 'https://ca.test/challenge/1',
            token: 'token-1',
        })
        expect(
            await transport.respondChallenge('https://ca.test/challenge/1')
        ).toEqual({ status: 'processing', retryAfterSeconds: 4 })

        const csr = buildCsrDer({
            domains: ['example.com'],
            privateKeyPem: generateCertificateKey(),
        })
        const finalized = await transport.finalizeOrder(
            'https://ca.test/finalize/1',
            csr
        )
        expect(finalized).toMatchObject({
            status: 'processing',
            retryAfterSeconds: 5,
        })
        const downloaded = await transport.fetchOrder('https://ca.test/order/1')
        expect(downloaded).toMatchObject({
            status: 'valid',
            certificate: 'https://ca.test/cert/1',
            expiresAt: '2027-01-15T11:00:00.000Z',
            retryAfterSeconds: 6,
        })
        const certificate = await transport.downloadCertificate(
            'https://ca.test/cert/1'
        )
        expect(certificate.pem).toContain('BEGIN CERTIFICATE')
        expect(certificate.retryAfterSeconds).toBe(7)

        // Every signed POST is a JWS with protected/payload/signature and an ES256 alg.
        const signed = calls.filter(
            (call) =>
                call.method === 'POST' &&
                call.url !== DIRECTORY &&
                call.url !== 'https://ca.test/new-account'
        )
        expect(signed.length).toBeGreaterThan(0)
        for (const call of signed) {
            const body = call.body as {
                protected: string
                payload: string
                signature: string
            }
            expect(typeof body.protected).toBe('string')
            expect(typeof body.payload).toBe('string')
            expect(typeof body.signature).toBe('string')
            const header = JSON.parse(
                Buffer.from(body.protected, 'base64url').toString()
            ) as { alg: string; nonce: string; url: string; kid?: string }
            expect(header.alg).toBe('ES256')
            expect(header.url).toBe(call.url)
            expect(header.nonce).toMatch(/^(nonce-|next-)/)
            expect(header.kid).toBe('https://ca.test/acct/1')
        }
        const finalizeCall = calls.find(
            (call) => call.url === 'https://ca.test/finalize/1'
        )
        const finalizePayload = JSON.parse(
            Buffer.from(
                (finalizeCall?.body as { payload: string }).payload,
                'base64url'
            ).toString()
        ) as { csr: string }
        expect(base64url(csr)).toBe(finalizePayload.csr)
    })

    it('maps CA problem+json errors to typed transport errors with Retry-After', async () => {
        const account = generateAcmeAccountKey()
        const fetchImpl = vi.fn((input: string | URL) => {
            const url = String(input)
            if (url === DIRECTORY) {
                return json({
                    newNonce: 'https://ca.test/new-nonce',
                    newAccount: 'https://ca.test/new-account',
                    newOrder: 'https://ca.test/new-order',
                })
            }
            if (url === 'https://ca.test/new-nonce') {
                return new Response(null, {
                    status: 200,
                    headers: { 'replay-nonce': 'n-1' },
                })
            }
            return json(
                {
                    type: 'urn:ietf:params:acme:error:rateLimited',
                    detail: 'slow down',
                },
                429,
                { 'retry-after': '12' }
            )
        })
        const transport = new AcmeHttp01FetchTransport({
            directoryUrl: DIRECTORY,
            accountKeyPem: account.privateKeyPem,
            accountUrl: 'https://ca.test/acct/1',
            fetch: fetchImpl as unknown as typeof fetch,
        })
        await expect(transport.newOrder(['example.com'])).rejects.toMatchObject(
            {
                step: 'newOrder',
                status: 429,
                type: 'urn:ietf:params:acme:error:rateLimited',
                retryAfterSeconds: 12,
            }
        )
        await expect(
            transport.newOrder(['example.com'])
        ).rejects.toBeInstanceOf(AcmeHttp01TransportError)
    })
})
