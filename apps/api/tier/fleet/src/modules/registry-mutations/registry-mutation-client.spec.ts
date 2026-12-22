import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
    RegistryMutationOciClient,
    RegistryOciClientError,
} from './registry-mutation-client'

const CREDENTIAL = { username: 'robot', password: 's3cret-token' }
const BASE = 'http://registry.test'
const MEDIA = 'application/vnd.oci.image.manifest.v1+json'
const INDEX_MEDIA = 'application/vnd.oci.image.index.v1+json'

function json(
    status: number,
    body: unknown,
    headers: Record<string, string> = {}
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    })
}

function manifestBody(tag: string): {
    readonly bytes: Uint8Array
    readonly digest: string
    readonly json: string
} {
    const json = JSON.stringify({
        schemaVersion: 2,
        mediaType: MEDIA,
        config: {
            mediaType: 'application/vnd.oci.image.config.v1+json',
            size: 12,
            digest: `sha256:${'c'.repeat(64)}`,
        },
        layers: [
            {
                mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip',
                size: 34,
                digest: `sha256:${'d'.repeat(64)}`,
            },
        ],
        annotations: { 'org.opencontainers.image.ref.name': tag },
    })
    const bytes = Buffer.from(json, 'utf8')
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    return { bytes, digest, json }
}

function headersOf(init: RequestInit | undefined): Headers {
    return new Headers(init?.headers)
}

describe('RegistryMutationOciClient auth', () => {
    it('starts with Basic, answers a Bearer challenge, reuses the scoped token and refreshes on 401', async () => {
        const seen: { url: string; auth: string | null }[] = []
        let tokenRequests = 0
        let activeToken = 'token-1'
        const body = manifestBody('v1')
        const fetchImpl = vi.fn((input: string | URL, init?: RequestInit) => {
            const url = input.toString()
            const headers = headersOf(init)
            seen.push({
                url,
                auth: headers.get('authorization'),
            })
            if (url.startsWith(`${BASE}/token`)) {
                tokenRequests += 1
                if (
                    headers.get('authorization') !==
                    `Basic ${Buffer.from('robot:s3cret-token').toString('base64')}`
                ) {
                    return json(401, { error: 'bad basic' })
                }
                return json(200, {
                    token: activeToken,
                    expires_in: 300,
                })
            }
            if (
                headers.get('authorization') ===
                'Basic ' + Buffer.from('robot:s3cret-token').toString('base64')
            ) {
                return new Response(null, {
                    status: 401,
                    headers: {
                        'www-authenticate': `Bearer realm="${BASE}/token",service="registry.test",scope="repository:acme/api:pull"`,
                    },
                })
            }
            if (headers.get('authorization') !== `Bearer ${activeToken}`) {
                return json(
                    401,
                    { error: 'bad bearer' },
                    {
                        'www-authenticate': `Bearer realm="${BASE}/token",service="registry.test",scope="repository:acme/api:pull"`,
                    }
                )
            }
            if (url.includes('/tags/list')) {
                return json(200, { tags: ['v1'] })
            }
            if (url.includes('/manifests/')) {
                return new Response(body.bytes, {
                    status: 200,
                    headers: {
                        'content-type': MEDIA,
                        'content-length': String(body.bytes.byteLength),
                        'docker-content-digest': body.digest,
                        'last-modified': '2026-12-16T00:00:00.000Z',
                    },
                })
            }
            return json(404, {})
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        expect(await client.listTags({ repository: 'acme/api' })).toEqual({
            tags: ['v1'],
            nextCursor: null,
        })
        expect(tokenRequests).toBe(1)
        // Basic was sent first on the registry request.
        expect(seen[0]?.auth).toBe(
            `Basic ${Buffer.from('robot:s3cret-token').toString('base64')}`
        )
        // Cached token reused for the manifest call (only one token request).
        const manifest = await client.getManifest('acme/api', 'v1')
        expect(manifest.digest).toBe(body.digest)
        expect(tokenRequests).toBe(1)

        // Rejected cached token triggers one forced refresh and succeeds.
        activeToken = 'token-2'
        const fetched = await client.getManifest('acme/api', 'v1')
        expect(fetched.digest).toBe(body.digest)
        expect(tokenRequests).toBe(2)
        expect(JSON.stringify(fetched)).not.toContain('s3cret-token')
        expect(JSON.stringify(fetched)).not.toContain('token-1')
        expect(JSON.stringify(fetched)).not.toContain('token-2')
    })

    it('maps token endpoint credential refusal to unauthorized without leaking the secret', async () => {
        const fetchImpl = vi.fn((input: string | URL) => {
            if (input.toString().startsWith(`${BASE}/token`)) {
                return json(401, { error: 'bad credential' })
            }
            return new Response(null, {
                status: 401,
                headers: {
                    'www-authenticate': `Bearer realm="${BASE}/token"`,
                },
            })
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        await expect(
            client.listTags({ repository: 'acme/api' })
        ).rejects.toMatchObject({
            kind: 'unauthorized',
            dependency: 'registry-auth',
        })
        try {
            await client.listTags({ repository: 'acme/api' })
        } catch (error) {
            expect(String(error)).not.toContain('s3cret-token')
            expect(String(error)).not.toContain('Basic ')
        }
    })
})

describe('RegistryMutationOciClient tags and manifests', () => {
    it('lists tags with pagination and resolves manifests bounded with media facts', async () => {
        const v1 = manifestBody('v1')
        const latest = manifestBody('v1')
        const v2 = manifestBody('v2')
        const fetchImpl = vi.fn((input: string | URL, init?: RequestInit) => {
            const url = new URL(input.toString())
            if (url.pathname === '/v2/acme/api/tags/list') {
                const last = url.searchParams.get('last')
                const n = Number(url.searchParams.get('n') ?? '50')
                if (n !== 2) {
                    return json(200, { tags: ['latest', 'v1', 'v2'] })
                }
                if (last === 'v1') {
                    return json(200, { tags: ['v2'] })
                }
                return json(
                    200,
                    { tags: ['latest', 'v1'] },
                    {
                        link: `<${BASE}/v2/acme/api/tags/list?n=2&last=v1>; rel="next"`,
                    }
                )
            }
            const ref = decodeURIComponent(url.pathname.split('/').pop() ?? '')
            const manifest = ref === 'v2' ? v2 : ref === 'latest' ? latest : v1
            if (init?.method === 'HEAD') {
                return new Response(null, {
                    status: 200,
                    headers: {
                        'content-type': MEDIA,
                        'content-length': String(manifest.bytes.byteLength),
                        'docker-content-digest': manifest.digest,
                        'last-modified': '2026-12-16T00:00:00.000Z',
                    },
                })
            }
            return new Response(manifest.bytes, {
                status: 200,
                headers: {
                    'content-type': MEDIA,
                    'content-length': String(manifest.bytes.byteLength),
                    'docker-content-digest': manifest.digest,
                },
            })
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        const first = await client.listTags({
            repository: 'acme/api',
            limit: 2,
        })
        expect(first).toEqual({
            tags: ['latest', 'v1'],
            nextCursor: 'v1',
        })
        const second = await client.listTags({
            repository: 'acme/api',
            cursor: 'v1',
            limit: 2,
        })
        expect(second).toEqual({ tags: ['v2'], nextCursor: null })

        const manifests = await client.listManifests({
            repository: 'acme/api',
            limit: 3,
        })
        expect(manifests.manifests).toHaveLength(2)
        expect(manifests.manifests[0]).toMatchObject({
            digest: v1.digest,
            mediaType: MEDIA,
            sizeBytes: v1.bytes.byteLength,
            updatedAt: '2026-12-16T00:00:00.000Z',
        })
        expect(manifests.manifests[0]?.tags).toEqual(['latest', 'v1'])
    })

    it('preserves raw bytes, exact content type and schema media type on getManifest', async () => {
        const body = manifestBody('v1')
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                new Response(body.bytes, {
                    status: 200,
                    headers: {
                        'content-type': `${MEDIA}; charset=utf-8`,
                        'docker-content-digest': body.digest,
                    },
                })
            )
        ) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        const manifest = await client.getManifest('acme/api', 'v1')
        expect(Buffer.from(manifest.bytes).toString('utf8')).toBe(body.json)
        expect(manifest.contentType).toBe(`${MEDIA}; charset=utf-8`)
        expect(manifest.mediaType).toBe(MEDIA)
        expect(manifest.schemaMediaType).toBe(MEDIA)
        expect(manifest.digest).toBe(body.digest)
    })

    it('refuses Docker-Content-Digest and digest-reference mismatches', async () => {
        const body = manifestBody('v1')
        const wrong = `sha256:${'0'.repeat(64)}`
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                new Response(body.bytes, {
                    status: 200,
                    headers: {
                        'content-type': MEDIA,
                        'docker-content-digest': wrong,
                    },
                })
            )
        ) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        await expect(
            client.getManifest('acme/api', 'v1')
        ).rejects.toMatchObject({
            kind: 'digest_mismatch',
            code: 'digest_header_mismatch',
            stage: 'manifest',
        })
        const digestFetch = vi.fn(() =>
            Promise.resolve(
                new Response(body.bytes, {
                    status: 200,
                    headers: {
                        'content-type': MEDIA,
                        'docker-content-digest': body.digest,
                    },
                })
            )
        ) as unknown as typeof fetch
        const digestClient = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl: digestFetch,
        })
        await expect(
            digestClient.getManifest('acme/api', `sha256:${'1'.repeat(64)}`)
        ).rejects.toMatchObject({
            kind: 'digest_mismatch',
            code: 'manifest_digest_mismatch',
        })
    })

    it('checks referrers and other tags sharing a digest', async () => {
        const v1 = manifestBody('v1')
        const shared = manifestBody('v1')
        const fetchImpl = vi.fn((input: string | URL, init?: RequestInit) => {
            const url = new URL(input.toString())
            if (url.pathname === '/v2/acme/api/tags/list') {
                return json(200, { tags: ['v1', 'shared'] })
            }
            if (url.pathname.includes('/referrers/')) {
                return json(200, {
                    schemaVersion: 2,
                    mediaType: INDEX_MEDIA,
                    manifests: [
                        {
                            digest: `sha256:${'e'.repeat(64)}`,
                            mediaType: MEDIA,
                            artifactType: 'application/vnd.example.sbom',
                        },
                    ],
                })
            }
            const ref = decodeURIComponent(url.pathname.split('/').pop() ?? '')
            const manifest = ref === 'shared' ? shared : v1
            if (init?.method === 'HEAD') {
                return new Response(null, {
                    status: 200,
                    headers: {
                        'content-type': MEDIA,
                        'content-length': String(manifest.bytes.byteLength),
                        'docker-content-digest': manifest.digest,
                    },
                })
            }
            return new Response(manifest.bytes, {
                status: 200,
                headers: {
                    'content-type': MEDIA,
                    'docker-content-digest': manifest.digest,
                },
            })
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        const sharedResult = await client.findTagsSharingDigest(
            'acme/api',
            v1.digest,
            'v1'
        )
        expect(sharedResult).toEqual({
            checked: true,
            tags: ['shared'],
            scanned: 1,
        })
        const refs = await client.getReferrers('acme/api', v1.digest)
        expect(refs.supported).toBe(true)
        expect(refs.referrers[0]?.artifactType).toBe(
            'application/vnd.example.sbom'
        )
        const unsupported = vi.fn(() =>
            Promise.resolve(json(404, {}))
        ) as unknown as typeof fetch
        const unsupportedClient = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl: unsupported,
        })
        await expect(
            unsupportedClient.getReferrers('acme/api', v1.digest)
        ).resolves.toEqual({ supported: false, referrers: [] })
    })
})

describe('RegistryMutationOciClient writes and deletes', () => {
    it('PUTs manifest bytes with exact Content-Type and verifies digest afterwards', async () => {
        const body = manifestBody('v1')
        const puts: { contentType: string | null; body: string }[] = []
        let headCalls = 0
        const fetchImpl = vi.fn((_input: string | URL, init?: RequestInit) => {
            const headers = headersOf(init)
            if (init?.method === 'PUT') {
                const bytes = Buffer.from(init.body as Uint8Array)
                puts.push({
                    contentType: headers.get('content-type'),
                    body: bytes.toString('utf8'),
                })
                return new Response(null, {
                    status: 201,
                    headers: { 'docker-content-digest': body.digest },
                })
            }
            if (init?.method === 'HEAD') {
                headCalls += 1
                return new Response(null, {
                    status: 200,
                    headers: {
                        'content-type': MEDIA,
                        'content-length': String(body.bytes.byteLength),
                        'docker-content-digest': body.digest,
                    },
                })
            }
            return json(404, {})
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        await client.putManifest({
            repository: 'acme/api',
            tag: 'v1-copy',
            bytes: body.bytes,
            contentType: `${MEDIA}; charset=utf-8`,
            expectedDigest: body.digest,
        })
        expect(puts).toHaveLength(1)
        expect(puts[0]?.contentType).toBe(`${MEDIA}; charset=utf-8`)
        expect(puts[0]?.body).toBe(body.json)
        expect(headCalls).toBe(1)
    })

    it('reports post-write digest mismatch as digest_mismatch after_put', async () => {
        const body = manifestBody('v1')
        const fetchImpl = vi.fn((_input: string | URL, init?: RequestInit) => {
            if (init?.method === 'PUT') {
                return new Response(null, {
                    status: 201,
                    headers: {
                        'docker-content-digest': `sha256:${'f'.repeat(64)}`,
                    },
                })
            }
            return json(404, {})
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        await expect(
            client.putManifest({
                repository: 'acme/api',
                tag: 'copy',
                bytes: body.bytes,
                contentType: MEDIA,
                expectedDigest: body.digest,
            })
        ).rejects.toMatchObject({
            kind: 'digest_mismatch',
            stage: 'after_put',
            code: 'post_write_digest_mismatch',
        })
    })

    it('types 405 immutability, 403 auth, 429 retry-after and timeout failures', async () => {
        const digest = `sha256:${'a'.repeat(64)}`
        const respond = (response: Response) =>
            vi.fn(() => Promise.resolve(response)) as unknown as typeof fetch
        const clientFor = (fetchImpl: typeof fetch) =>
            new RegistryMutationOciClient({
                host: 'registry.test',
                credential: CREDENTIAL,
                baseUrl: BASE,
                fetchImpl,
            })
        await expect(
            clientFor(
                respond(new Response(null, { status: 405 }))
            ).deleteManifestByDigest('acme/api', digest)
        ).rejects.toMatchObject({
            kind: 'method_not_allowed',
            code: 'immutable',
            dependency: 'registry-immutability',
        })
        await expect(
            clientFor(respond(json(403, {}))).deleteManifestByDigest(
                'acme/api',
                digest
            )
        ).rejects.toMatchObject({ kind: 'forbidden' })
        await expect(
            clientFor(
                respond(json(429, {}, { 'retry-after': '17' }))
            ).deleteManifestByDigest('acme/api', digest)
        ).rejects.toMatchObject({
            kind: 'rate_limited',
            retryAfterSeconds: 17,
            dependency: 'registry-rate-limit',
        })
        const timeoutFetch = vi.fn(() =>
            Promise.reject(
                Object.assign(new Error('timed out'), { name: 'TimeoutError' })
            )
        ) as unknown as typeof fetch
        await expect(
            clientFor(timeoutFetch).deleteManifestByDigest('acme/api', digest)
        ).rejects.toMatchObject({
            kind: 'timeout',
            dependency: 'registry-network',
        })
    })

    it('redacts credentials/tokens from transport errors', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.reject(
                new Error(
                    'socket failed with s3cret-token and Bearer abc.def.ghi'
                )
            )
        ) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        let caught: unknown
        try {
            await client.listTags({ repository: 'acme/api' })
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(RegistryOciClientError)
        const message = (caught as Error).message
        expect(message).not.toContain('s3cret-token')
        expect(message).not.toContain('abc.def.ghi')
    })

    it('checks target blobs and child manifests for copy safety', async () => {
        const blob = `sha256:${'b'.repeat(64)}`
        const fetchImpl = vi.fn((input: string | URL, init?: RequestInit) => {
            const path = decodeURIComponent(new URL(input.toString()).pathname)
            if (path.includes('/blobs/')) {
                return new Response(null, {
                    status: path.endsWith(blob) ? 200 : 404,
                })
            }
            if (path.includes('/manifests/') && init?.method === 'HEAD') {
                return new Response(null, { status: 404 })
            }
            return json(404, {})
        }) as unknown as typeof fetch
        const client = new RegistryMutationOciClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: BASE,
            fetchImpl,
        })
        expect(await client.blobExists('acme/api', blob)).toBe(true)
        expect(await client.manifestExists('acme/api', blob)).toBe(false)
    })
})
