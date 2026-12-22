import { describe, expect, it } from 'vitest'

import {
    S3ObjectTooLargeError,
    createS3Client,
    createS3ServiceClient,
    S3_MAX_PRESIGN_SECONDS,
    type S3Fetch,
    type S3FetchResponse,
} from './s3-client'

const NOW = new Date('2026-01-02T03:04:05.000Z')
const CREDENTIALS = {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
}

type Call = {
    readonly url: string
    readonly method: string
    readonly headers: Record<string, string>
    readonly body?: Uint8Array
}

function response(
    status: number,
    options: {
        body?: string
        bytes?: Uint8Array
        headers?: Record<string, string>
    } = {}
): S3FetchResponse {
    const headers = new Map(
        Object.entries(options.headers ?? {}).map(([name, value]) => [
            name.toLowerCase(),
            value,
        ])
    )
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
        text: () => Promise.resolve(options.body ?? ''),
        arrayBuffer: () =>
            Promise.resolve(
                (options.bytes ?? new TextEncoder().encode(options.body ?? ''))
                    .buffer as ArrayBuffer
            ),
    }
}

function recordingFetch(
    handler: (call: Call) => S3FetchResponse | Promise<S3FetchResponse>
) {
    const calls: Call[] = []
    const fetch: S3Fetch = async (url, init) => {
        const call = {
            url,
            method: init.method,
            headers: init.headers,
            body: init.body,
        }
        calls.push(call)
        return handler(call)
    }
    return { fetch, calls }
}

const service = (fetch: S3Fetch) =>
    createS3ServiceClient({
        endpoint: 'http://s3.test:9000',
        region: 'eu-west-1',
        credentials: CREDENTIALS,
        fetch,
        now: () => NOW,
    })

const bucketClient = (fetch: S3Fetch, prefix = 'app') =>
    createS3Client({
        endpoint: 'http://s3.test:9000',
        region: 'eu-west-1',
        bucket: 'tenant-bucket',
        credentials: CREDENTIALS,
        prefix,
        forcePathStyle: true,
        fetch,
        now: () => NOW,
    })

describe('S3 service client: buckets', () => {
    it('creates a bucket with a location constraint outside us-east-1', async () => {
        const { fetch, calls } = recordingFetch(() => response(200))
        await service(fetch).createBucket('tenant-bucket')

        expect(calls[0]?.url).toBe('http://s3.test:9000/tenant-bucket')
        expect(calls[0]?.method).toBe('PUT')
        expect(calls[0]?.headers.authorization).toContain(
            'Credential=AKIDEXAMPLE/20260102/eu-west-1/s3/aws4_request'
        )
        expect(new TextDecoder().decode(calls[0]?.body)).toContain(
            '<LocationConstraint>eu-west-1</LocationConstraint>'
        )
    })

    it('omits the create configuration in us-east-1', async () => {
        const { fetch, calls } = recordingFetch(() => response(200))
        const client = createS3ServiceClient({
            endpoint: 'https://s3.example.com',
            region: 'us-east-1',
            credentials: CREDENTIALS,
            fetch,
            now: () => NOW,
        })
        await client.createBucket('tenant-bucket')
        expect(calls[0]?.body).toBeUndefined()
        expect(calls[0]?.headers['x-amz-content-sha256']).toBe(
            'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
        )
    })

    it('surfaces a 409 as a typed error the caller can inspect', async () => {
        const { fetch } = recordingFetch(() =>
            response(409, {
                body: '<Error><Code>BucketAlreadyOwnedByYou</Code><Message>owned</Message></Error>',
            })
        )
        let error: unknown
        try {
            await service(fetch).createBucket('tenant-bucket')
        } catch (cause) {
            error = cause
        }
        if (!(error instanceof Error)) throw error
        expect((error as { status?: number }).status).toBe(409)
        expect((error as { code?: string }).code).toBe(
            'BucketAlreadyOwnedByYou'
        )
        expect(error.message).not.toContain(CREDENTIALS.secretAccessKey)
    })

    it('deletes a bucket and treats 404 as already absent', async () => {
        const present = recordingFetch(() => response(204))
        await expect(
            service(present.fetch).deleteBucket('tenant-bucket')
        ).resolves.toBe(true)
        expect(present.calls[0]?.method).toBe('DELETE')

        const absent = recordingFetch(() => response(404))
        await expect(
            service(absent.fetch).deleteBucket('tenant-bucket')
        ).resolves.toBe(false)
    })

    it('lists buckets from the service root', async () => {
        const xml =
            '<ListAllMyBucketsResult><Buckets>' +
            '<Bucket><Name>alpha</Name><CreationDate>2026-01-01T00:00:00Z</CreationDate></Bucket>' +
            '<Bucket><Name>beta</Name></Bucket>' +
            '</Buckets></ListAllMyBucketsResult>'
        const { fetch, calls } = recordingFetch(() =>
            response(200, { body: xml })
        )
        const buckets = await service(fetch).listBuckets()

        expect(calls[0]?.url).toBe('http://s3.test:9000/')
        expect(buckets).toEqual([
            { name: 'alpha', creationDate: '2026-01-01T00:00:00Z' },
            { name: 'beta', creationDate: null },
        ])
    })

    it('reports bucket presence from HEAD without throwing on 404', async () => {
        const present = recordingFetch(() => response(200))
        await expect(
            service(present.fetch).headBucket('tenant-bucket')
        ).resolves.toEqual({ exists: true, status: 200, reason: null })

        const absent = recordingFetch(() => response(404))
        await expect(
            service(absent.fetch).headBucket('tenant-bucket')
        ).resolves.toEqual({ exists: false, status: 404, reason: null })

        const broken = recordingFetch(() =>
            response(503, { body: '<Error><Code>SlowDown</Code></Error>' })
        )
        const probe = await service(broken.fetch).headBucket('tenant-bucket')
        expect(probe.exists).toBe(false)
        expect(probe.status).toBe(503)
        expect(probe.reason).toContain('SlowDown')
        expect(probe.reason).not.toContain(CREDENTIALS.secretAccessKey)
    })
})

describe('S3 bucket client: CORS and lifecycle', () => {
    it('sends a CORS configuration with XML escaping and reads it back', async () => {
        const put = recordingFetch(() => response(200))
        const client = bucketClient(put.fetch)
        await client.putBucketCors([
            {
                id: 'web',
                allowedOrigins: ['https://console.example.com'],
                allowedMethods: ['GET', 'PUT'],
                allowedHeaders: ['content-type'],
                exposeHeaders: ['etag'],
                maxAgeSeconds: 600,
            },
            {
                allowedOrigins: ['*'],
                allowedMethods: ['GET'],
            },
        ])

        expect(put.calls[0]?.url).toBe(
            'http://s3.test:9000/tenant-bucket?cors='
        )
        expect(put.calls[0]?.method).toBe('PUT')
        const body = new TextDecoder().decode(put.calls[0]?.body)
        expect(body).toContain(
            '<AllowedOrigin>https://console.example.com</AllowedOrigin>'
        )
        expect(body).toContain('<AllowedMethod>GET</AllowedMethod>')
        expect(body).toContain('<MaxAgeSeconds>600</MaxAgeSeconds>')

        const escaping = recordingFetch(() => response(200))
        await bucketClient(escaping.fetch).putBucketCors([
            {
                allowedOrigins: ['https://a.example.com?x=1&y=<2>'],
                allowedMethods: ['GET'],
            },
        ])
        expect(new TextDecoder().decode(escaping.calls[0]?.body)).toContain(
            'https://a.example.com?x=1&amp;y=&lt;2&gt;'
        )
    })

    it('parses a CORS response and returns null when no configuration exists', async () => {
        const xml =
            '<CORSConfiguration><CORSRule>' +
            '<ID>web</ID><AllowedOrigin>*</AllowedOrigin>' +
            '<AllowedMethod>GET</AllowedMethod><AllowedMethod>PUT</AllowedMethod>' +
            '<AllowedHeader>*</AllowedHeader><MaxAgeSeconds>300</MaxAgeSeconds>' +
            '</CORSRule></CORSConfiguration>'
        const { fetch } = recordingFetch(() => response(200, { body: xml }))
        await expect(bucketClient(fetch).getBucketCors()).resolves.toEqual([
            {
                id: 'web',
                allowedOrigins: ['*'],
                allowedMethods: ['GET', 'PUT'],
                allowedHeaders: ['*'],
                exposeHeaders: [],
                maxAgeSeconds: 300,
            },
        ])

        const absent = recordingFetch(() => response(404))
        await expect(
            bucketClient(absent.fetch).getBucketCors()
        ).resolves.toBeNull()
    })

    it('deletes a CORS configuration idempotently', async () => {
        const { fetch, calls } = recordingFetch(() => response(404))
        await expect(
            bucketClient(fetch).deleteBucketCors()
        ).resolves.toBeUndefined()
        expect(calls[0]?.method).toBe('DELETE')
        expect(calls[0]?.url).toContain('cors')
    })

    it('sends a lifecycle rule and parses the stored one', async () => {
        const put = recordingFetch(() => response(200))
        await bucketClient(put.fetch).putBucketLifecycle([
            { id: 'retention', prefix: 'logs/', expirationDays: 30 },
        ])
        expect(put.calls[0]?.url).toContain('lifecycle')
        const body = new TextDecoder().decode(put.calls[0]?.body)
        expect(body).toContain('<Status>Enabled</Status>')
        expect(body).toContain('<Prefix>logs/</Prefix>')
        expect(body).toContain('<Days>30</Days>')

        const xml =
            '<LifecycleConfiguration><Rule><ID>retention</ID><Status>Enabled</Status>' +
            '<Filter><Prefix>logs/</Prefix></Filter>' +
            '<Expiration><Days>30</Days></Expiration></Rule></LifecycleConfiguration>'
        const get = recordingFetch(() => response(200, { body: xml }))
        await expect(
            bucketClient(get.fetch).getBucketLifecycle()
        ).resolves.toEqual([
            {
                id: 'retention',
                prefix: 'logs/',
                enabled: true,
                expirationDays: 30,
            },
        ])

        const absent = recordingFetch(() => response(404))
        await expect(
            bucketClient(absent.fetch).getBucketLifecycle()
        ).resolves.toBeNull()
    })

    it('rejects an empty CORS/lifecycle configuration instead of sending nothing', async () => {
        const { fetch } = recordingFetch(() => response(200))
        const client = bucketClient(fetch)
        await expect(client.putBucketCors([])).rejects.toThrow(TypeError)
        await expect(client.putBucketLifecycle([])).rejects.toThrow(TypeError)
    })
})

describe('S3 bucket client: presigned URLs', () => {
    it('signs a GET URL with the query algorithm, prefix and expiry', async () => {
        const { fetch } = recordingFetch(() => response(200))
        const client = bucketClient(fetch)
        const signed = await client.presignGetObject('reports/a.csv', 900)

        const url = new URL(signed.url)
        expect(url.origin + url.pathname).toBe(
            'http://s3.test:9000/tenant-bucket/app/reports/a.csv'
        )
        expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
        expect(url.searchParams.get('X-Amz-Credential')).toBe(
            'AKIDEXAMPLE/20260102/eu-west-1/s3/aws4_request'
        )
        expect(url.searchParams.get('X-Amz-Date')).toBe('20260102T030405Z')
        expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
        expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host')
        expect(url.searchParams.get('X-Amz-Signature')).toMatch(
            /^[0-9a-f]{64}$/
        )
        expect(signed.method).toBe('GET')
        expect(signed.expiresAt).toBe('2026-01-02T03:19:05.000Z')
        expect(signed.url).not.toContain(CREDENTIALS.secretAccessKey)
    })

    it('is deterministic for one clock and changes with the expiry', async () => {
        const { fetch } = recordingFetch(() => response(200))
        const client = bucketClient(fetch)
        const first = await client.presignGetObject('a.bin', 60)
        const second = await client.presignGetObject('a.bin', 60)
        const shorter = await client.presignGetObject('a.bin', 30)
        expect(first.url).toBe(second.url)
        expect(shorter.url).not.toBe(first.url)
    })

    it('carries a session token and the content type a PUT must send', async () => {
        const { fetch } = recordingFetch(() => response(200))
        const client = createS3Client({
            endpoint: 'https://s3.example.com',
            region: 'us-east-1',
            bucket: 'tenant-bucket',
            credentials: { ...CREDENTIALS, sessionToken: 'session-token' },
            forcePathStyle: false,
            fetch,
            now: () => NOW,
        })
        const signed = await client.presignPutObject(
            'uploads/a.txt',
            600,
            'text/plain'
        )
        const url = new URL(signed.url)
        expect(url.host).toBe('tenant-bucket.s3.example.com')
        expect(url.searchParams.get('X-Amz-Security-Token')).toBe(
            'session-token'
        )
        expect(signed.headers).toEqual({ 'content-type': 'text/plain' })
        expect(signed.method).toBe('PUT')
    })

    it('bounds the expiry and refuses a value outside 1..604800 seconds', async () => {
        const { fetch } = recordingFetch(() => response(200))
        const client = bucketClient(fetch)
        await expect(client.presignGetObject('a.bin', 0)).rejects.toThrow(
            TypeError
        )
        await expect(
            client.presignGetObject('a.bin', S3_MAX_PRESIGN_SECONDS + 1)
        ).rejects.toThrow(TypeError)
        await expect(client.presignGetObject('a.bin', 1.5)).rejects.toThrow(
            TypeError
        )
    })
})

describe('S3 bucket client: bounded listing', () => {
    it('paginates with continuation tokens and reports the totals', async () => {
        const first =
            '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken>' +
            '<Contents><Key>app/a</Key><Size>10</Size></Contents></ListBucketResult>'
        const second =
            '<ListBucketResult><IsTruncated>false</IsTruncated>' +
            '<Contents><Key>app/b</Key><Size>20</Size></Contents></ListBucketResult>'
        let page = 0
        const { fetch, calls } = recordingFetch(() => {
            const body = page === 0 ? first : second
            page += 1
            return response(200, { body })
        })
        const listing = await bucketClient(fetch).listAllObjects()

        expect(listing.objects.map((object) => object.key)).toEqual([
            'app/a',
            'app/b',
        ])
        expect(listing.sizeBytes).toBe(30)
        expect(listing.truncated).toBe(false)
        expect(calls[0]?.url).toContain('prefix=app%2F')
        expect(calls[1]?.url).toContain('continuation-token=next')
    })

    it('stops at the hard cap and says the answer is truncated', async () => {
        const pageXml = (start: number, next: string | null) =>
            `<ListBucketResult><IsTruncated>${next === null ? 'false' : 'true'}</IsTruncated>${
                next === null
                    ? ''
                    : `<NextContinuationToken>${next}</NextContinuationToken>`
            }${Array.from(
                { length: 3 },
                (_, index) =>
                    `<Contents><Key>app/${String(start + index)}</Key><Size>1</Size></Contents>`
            ).join('')}</ListBucketResult>`
        let page = 0
        const { fetch } = recordingFetch(() => {
            const body = page === 0 ? pageXml(0, 'next') : pageXml(3, null)
            page += 1
            return response(200, { body })
        })
        const listing = await bucketClient(fetch).listAllObjects('', {
            maxObjects: 4,
        })
        expect(listing.objects).toHaveLength(4)
        expect(listing.truncated).toBe(true)
        expect(listing.sizeBytes).toBe(4)
    })
})

describe('S3 bucket client: paginated object browser listing', () => {
    it('sends prefix, delimiter, max-keys and continuation token and parses common prefixes', async () => {
        const xml =
            '<ListBucketResult><IsTruncated>true</IsTruncated>' +
            '<NextContinuationToken>tok+&amp;en</NextContinuationToken>' +
            '<Contents><Key>app/reports/a &amp; b.csv</Key><Size>12</Size><ETag>&quot;e1&quot;</ETag></Contents>' +
            '<CommonPrefixes><Prefix>app/reports/2026/</Prefix></CommonPrefixes>' +
            '<CommonPrefixes><Prefix>app/reports/2026/</Prefix></CommonPrefixes>' +
            '</ListBucketResult>'
        const { fetch, calls } = recordingFetch(() =>
            response(200, { body: xml })
        )
        const page = await bucketClient(fetch).listObjectsPage({
            prefix: 'reports',
            delimiter: '/',
            continuationToken: 'prev',
            maxKeys: 25,
        })
        const url = new URL(calls[0]?.url ?? '')
        expect(url.searchParams.get('list-type')).toBe('2')
        expect(url.searchParams.get('prefix')).toBe('app/reports')
        expect(url.searchParams.get('delimiter')).toBe('/')
        expect(url.searchParams.get('max-keys')).toBe('25')
        expect(url.searchParams.get('continuation-token')).toBe('prev')
        expect(page.objects).toEqual([
            {
                key: 'app/reports/a & b.csv',
                sizeBytes: 12,
                etag: 'e1',
            },
        ])
        expect(page.commonPrefixes).toEqual(['app/reports/2026/'])
        expect(page.nextContinuationToken).toBe('tok+&en')
        expect(page.isTruncated).toBe(true)
    })

    it('returns an empty page only from a real 2xx empty listing and rejects invalid bounds', async () => {
        const empty = recordingFetch(() =>
            response(200, {
                body: '<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>',
            })
        )
        await expect(
            bucketClient(empty.fetch).listObjectsPage()
        ).resolves.toEqual({
            objects: [],
            commonPrefixes: [],
            nextContinuationToken: null,
            isTruncated: false,
        })
        expect(empty.calls[0]?.url).toContain('max-keys=100')

        const { fetch } = recordingFetch(() => response(200))
        await expect(
            bucketClient(fetch).listObjectsPage({ maxKeys: 1001 })
        ).rejects.toThrow(TypeError)
        await expect(
            bucketClient(fetch).listObjectsPage({ delimiter: 'a\nb' })
        ).rejects.toThrow(TypeError)
        await expect(
            bucketClient(fetch).listObjectsPage({ maxKeys: 0 })
        ).rejects.toThrow(TypeError)
    })

    it('surfaces a provider failure as S3RequestError without credentials', async () => {
        const { fetch } = recordingFetch(() =>
            response(503, {
                body: '<Error><Code>SlowDown</Code><Message>retry &amp; wait</Message></Error>',
            })
        )
        const error = await bucketClient(fetch)
            .listObjectsPage({ prefix: 'reports/' })
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(Error)
        expect((error as { status?: number }).status).toBe(503)
        expect((error as Error).message).toContain('SlowDown')
        expect((error as Error).message).not.toContain(
            CREDENTIALS.secretAccessKey
        )
    })
})

describe('S3 bucket client: bounded reads and conditional delete', () => {
    it('refuses an oversized content-length before reading the body', async () => {
        let arrayBufferCalled = false
        let cancelled = false
        const fetch: S3Fetch = () =>
            Promise.resolve({
                ok: true,
                status: 200,
                headers: {
                    get: (name) =>
                        name.toLowerCase() === 'content-length' ? '9999' : null,
                },
                body: {
                    getReader: () => ({
                        read: () => Promise.resolve({ done: true }),
                        cancel: () => {
                            cancelled = true
                            return Promise.resolve()
                        },
                        releaseLock: () => undefined,
                    }),
                    cancel: () => {
                        cancelled = true
                        return Promise.resolve()
                    },
                },
                text: () => Promise.resolve(''),
                arrayBuffer: () => {
                    arrayBufferCalled = true
                    return Promise.resolve(new ArrayBuffer(9999))
                },
            })
        const error = await bucketClient(fetch)
            .getObject('large.bin', { maxBytes: 16 })
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(S3ObjectTooLargeError)
        expect((error as S3ObjectTooLargeError).maxBytes).toBe(16)
        expect((error as S3ObjectTooLargeError).observedBytes).toBe(9999)
        expect(arrayBufferCalled).toBe(false)
        expect(cancelled).toBe(true)
    })

    it('reads chunks up to the cap and aborts a chunked overflow', async () => {
        const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])]
        let index = 0
        let cancelCalled: boolean
        const streamResponse: S3FetchResponse = {
            ok: true,
            status: 200,
            headers: { get: () => null },
            body: {
                getReader: () => ({
                    read: () => {
                        if (index >= chunks.length) {
                            return Promise.resolve({ done: true })
                        }
                        const value = chunks[index]
                        index += 1
                        return Promise.resolve({
                            done: false,
                            value: value as Uint8Array,
                        })
                    },
                    cancel: () => {
                        cancelCalled = true
                        return Promise.resolve()
                    },
                    releaseLock: () => undefined,
                }),
            },
            text: () => Promise.resolve(''),
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        }
        const ok = await bucketClient(() =>
            Promise.resolve(streamResponse)
        ).getObject('chunks.bin', { maxBytes: 6 })
        expect(ok?.body).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]))

        index = 0
        cancelCalled = false
        const overflow = await bucketClient(() =>
            Promise.resolve(streamResponse)
        )
            .getObject('chunks.bin', { maxBytes: 5 })
            .catch((cause: unknown) => cause)
        expect(overflow).toBeInstanceOf(S3ObjectTooLargeError)
        expect((overflow as S3ObjectTooLargeError).observedBytes).toBe(6)
        expect(cancelCalled).toBe(true)
    })

    it('caps an arrayBuffer fallback and rejects invalid maxBytes', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, { bytes: new Uint8Array(8) })
        )
        const error = await bucketClient(fetch)
            .getObject('large.bin', { maxBytes: 4 })
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(S3ObjectTooLargeError)
        await expect(
            bucketClient(fetch).getObject('a.bin', { maxBytes: -1 })
        ).rejects.toThrow(TypeError)
    })

    it('sends If-Match on conditional deleteObject and validates it', async () => {
        const { fetch, calls } = recordingFetch(() => response(204))
        await expect(
            bucketClient(fetch).deleteObject('a.bin', { ifMatch: 'etag-1' })
        ).resolves.toBe(true)
        expect(calls[0]?.method).toBe('DELETE')
        expect(calls[0]?.headers['if-match']).toBe('etag-1')
        await expect(
            bucketClient(fetch).deleteObject('a.bin', {
                ifMatch: 'bad\nvalue',
            })
        ).rejects.toThrow(TypeError)
        const absent = recordingFetch(() => response(404))
        await expect(
            bucketClient(absent.fetch).deleteObject('a.bin', {
                ifMatch: 'etag-1',
            })
        ).resolves.toBe(false)
    })
})
