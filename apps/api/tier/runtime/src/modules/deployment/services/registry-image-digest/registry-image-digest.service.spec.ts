import { createHash } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { RegistryCredentials } from '../../../runners/registry-credentials.service'

import { RegistryImageDigest } from './registry-image-digest.service'

const IMAGE = 'ghcr.io/acme/app:latest'
const DIGEST = `sha256:${'c'.repeat(64)}`

function harness(
    responses: (Response | (() => Promise<Response>))[],
    auth: unknown = { username: 'user', password: 'secret' }
) {
    let index = 0
    const fetchImpl = vi.fn(async () => {
        const next = responses[index]
        index += 1
        if (next === undefined) {
            throw new Error(`unexpected request ${String(index)}`)
        }
        return typeof next === 'function' ? next() : next
    })
    const credentials = {
        list: vi.fn(() => Effect.succeed([])),
        authForImage: vi.fn(() => Effect.succeed(auth)),
    }
    const service = new RegistryImageDigest.live(
        fetchImpl as unknown as typeof fetch
    )

    const resolveEffect = (
        image = IMAGE
    ): Effect.Effect<
        { digest: string; source: 'reference' | 'registry' },
        RuntimeInvalid
    > =>
        service
            .resolveDigest(image)
            .pipe(
                Effect.provideService(RegistryCredentials, credentials as never)
            ) as Effect.Effect<
            { digest: string; source: 'reference' | 'registry' },
            RuntimeInvalid
        >
    const resolve = (image = IMAGE) => Effect.runPromise(resolveEffect(image))

    return { resolve, resolveEffect, fetchImpl, credentials }
}

function manifestResponse(digest: string | null): Response {
    const headers = new Headers()
    if (digest !== null) headers.set('docker-content-digest', digest)
    return new Response(null, { status: 200, headers })
}

describe('registry image digest resolution', () => {
    it('answers a digest-pinned reference without calling the registry', async () => {
        const harnessed = harness([])

        const resolved = await harnessed.resolve(`ghcr.io/acme/app@${DIGEST}`)

        expect(resolved).toEqual({ digest: DIGEST, source: 'reference' })
        expect(harnessed.fetchImpl).not.toHaveBeenCalled()
    })

    it('reads Docker-Content-Digest from the manifest response', async () => {
        const harnessed = harness([manifestResponse(DIGEST)])

        const resolved = await harnessed.resolve()

        expect(resolved).toEqual({ digest: DIGEST, source: 'registry' })
        expect(harnessed.fetchImpl).toHaveBeenCalledTimes(1)
        const [url, init] = harnessed.fetchImpl.mock.calls[0] as unknown as [
            string,
            RequestInit,
        ]
        expect(url).toBe('https://ghcr.io/v2/acme/app/manifests/latest')
        expect(init.method).toBe('HEAD')
        expect(new Headers(init.headers).get('authorization')).toBe(
            `Basic ${Buffer.from('user:secret').toString('base64')}`
        )
    })

    it('exchanges a bearer challenge with the stored credential', async () => {
        const challenge = new Response(null, {
            status: 401,
            headers: {
                'www-authenticate':
                    'Bearer realm="https://auth.example/token",service="ghcr.io"',
            },
        })
        const token = new Response(JSON.stringify({ token: 'issued' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        })
        const harnessed = harness([challenge, token, manifestResponse(DIGEST)])

        const resolved = await harnessed.resolve()

        expect(resolved.digest).toBe(DIGEST)
        expect(harnessed.fetchImpl).toHaveBeenCalledTimes(3)
        const tokenCall = harnessed.fetchImpl.mock.calls[1] as unknown as [
            URL,
            RequestInit,
        ]
        expect(String(tokenCall[0])).toContain('service=ghcr.io')
        expect(String(tokenCall[0])).toContain(
            'scope=repository%3Aacme%2Fapp%3Apull'
        )
        const retry = harnessed.fetchImpl.mock.calls[2] as unknown as [
            string,
            RequestInit,
        ]
        expect(new Headers(retry[1].headers).get('authorization')).toBe(
            'Bearer issued'
        )
    })

    it('hashes the manifest body when the header is absent', async () => {
        const manifest = Buffer.from('{"schemaVersion":2}')
        const harnessed = harness([
            manifestResponse(null),
            new Response(manifest, {
                status: 200,
                headers: {
                    'content-type':
                        'application/vnd.oci.image.manifest.v1+json',
                },
            }),
        ])

        const resolved = await harnessed.resolve()

        expect(resolved.digest).toBe(
            `sha256:${createHash('sha256').update(manifest).digest('hex')}`
        )
        expect(harnessed.fetchImpl).toHaveBeenCalledTimes(2)
        const [, init] = harnessed.fetchImpl.mock.calls[1] as unknown as [
            string,
            RequestInit,
        ]
        expect(init.method).toBe('GET')
    })

    it('fails explicitly when the registry does not know the tag', async () => {
        const harnessed = harness([new Response(null, { status: 404 })])

        const error = await Effect.runPromise(
            Effect.flip(harnessed.resolveEffect())
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(error.reason).toContain('404')
    })

    it('fails explicitly when a private registry rejects the credential', async () => {
        const harnessed = harness(
            [
                new Response(null, {
                    status: 401,
                    headers: {
                        'www-authenticate':
                            'Bearer realm="https://auth.example/token"',
                    },
                }),
                new Response(null, { status: 401 }),
            ],
            null
        )

        const error = await Effect.runPromise(
            Effect.flip(harnessed.resolveEffect())
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(error.reason).toContain('401')
    })
})
