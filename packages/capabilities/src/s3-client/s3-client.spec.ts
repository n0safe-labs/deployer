import { describe, expect, it } from 'vitest'

import { createS3Client, type S3Fetch, type S3FetchResponse } from './s3-client'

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

function client(
    fetch: S3Fetch,
    forcePathStyle: boolean,
    prefix = 'deployer-backups'
) {
    return createS3Client({
        endpoint: 'http://s3.test:9000',
        region: 'eu-west-1',
        bucket: 'backups',
        credentials: CREDENTIALS,
        prefix,
        forcePathStyle,
        fetch,
        now: () => NOW,
    })
}

describe('s3 client signing', () => {
    it('uses path-style URLs and SigV4 headers for PUT', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, { headers: { etag: '"abc"' } })
        )
        const s3 = client(fetch, true)
        const body = new TextEncoder().encode('archive')

        const result = await s3.putObject('platform-db/id.dump', body, {
            contentType: 'application/octet-stream',
            sha256: 'a'.repeat(64),
        })

        expect(calls[0]?.url).toBe(
            'http://s3.test:9000/backups/deployer-backups/platform-db/id.dump'
        )
        expect(calls[0]?.method).toBe('PUT')
        expect(calls[0]?.headers['x-amz-content-sha256']).toBe('a'.repeat(64))
        expect(calls[0]?.headers['x-amz-meta-sha256']).toBe('a'.repeat(64))
        expect(calls[0]?.headers.authorization).toContain(
            'Credential=AKIDEXAMPLE/20260102/eu-west-1/s3/aws4_request'
        )
        expect(calls[0]?.headers.authorization).not.toContain(
            CREDENTIALS.secretAccessKey
        )
        expect(result.key).toBe('deployer-backups/platform-db/id.dump')
        expect(result.etag).toBe('abc')
    })

    it('uses virtual-host URLs when path style is off', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, { headers: { 'content-length': '4' } })
        )
        const s3 = client(fetch, false, '')

        await s3.headObject('platform-db/id.dump')

        expect(calls[0]?.url).toBe(
            'http://backups.s3.test:9000/platform-db/id.dump'
        )
        expect(calls[0]?.headers.host).toBeUndefined()
        expect(calls[0]?.headers.authorization).toContain(
            'SignedHeaders=host;x-amz-content-sha256;x-amz-date'
        )
    })

    it('includes the session token when one is configured', async () => {
        const { fetch, calls } = recordingFetch(() => response(200))
        const s3 = createS3Client({
            endpoint: 'https://s3.test',
            region: 'eu-west-1',
            bucket: 'backups',
            credentials: { ...CREDENTIALS, sessionToken: 'token' },
            forcePathStyle: true,
            fetch,
            now: () => NOW,
        })

        await s3.deleteObject('a.txt')

        expect(calls[0]?.headers['x-amz-security-token']).toBe('token')
        expect(calls[0]?.headers.authorization).toContain(
            'x-amz-security-token'
        )
    })
})

describe('s3 client operations', () => {
    it('treats a HEAD 404 as absent and a GET 404 as null', async () => {
        const { fetch } = recordingFetch(() => response(404))
        const s3 = client(fetch, true)
        await expect(s3.headObject('missing.dump')).resolves.toBeNull()
        await expect(s3.getObject('missing.dump')).resolves.toBeNull()
    })

    it('returns object bytes and checksum metadata from GET', async () => {
        const bytes = new TextEncoder().encode('hello')
        const { fetch } = recordingFetch(() =>
            response(200, {
                bytes,
                headers: {
                    'content-length': '5',
                    etag: '"etag"',
                    'x-amz-meta-sha256': 'b'.repeat(64),
                },
            })
        )
        const s3 = client(fetch, true)
        const object = await s3.getObject('a.bin')
        expect(object?.body).toEqual(bytes)
        expect(object?.sizeBytes).toBe(5)
        expect(object?.sha256).toBe('b'.repeat(64))
    })

    it('treats a DELETE 404 as already absent', async () => {
        const { fetch } = recordingFetch(() => response(404))
        const s3 = client(fetch, true)
        await expect(s3.deleteObject('a.bin')).resolves.toBe(false)
    })

    it('lists objects across continuation pages', async () => {
        const first = `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken><Contents><Key>deployer-backups/platform-db/a.json</Key><Size>10</Size><ETag>"a"</ETag></Contents></ListBucketResult>`
        const second = `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>deployer-backups/platform-db/b.json</Key><Size>20</Size><ETag>"b"</ETag></Contents></ListBucketResult>`
        let page = 0
        const { fetch, calls } = recordingFetch(() => {
            const body = page === 0 ? first : second
            page += 1
            return response(200, { body })
        })
        const s3 = client(fetch, true)
        const objects = await s3.listObjects('platform-db/')
        expect(objects).toEqual([
            {
                key: 'deployer-backups/platform-db/a.json',
                sizeBytes: 10,
                etag: 'a',
            },
            {
                key: 'deployer-backups/platform-db/b.json',
                sizeBytes: 20,
                etag: 'b',
            },
        ])
        expect(calls[0]?.url).toContain('prefix=deployer-backups%2Fplatform-db')
        expect(calls[1]?.url).toContain('continuation-token=next')
    })

    it('reports a bounded, credential-free error for a failed request', async () => {
        const { fetch } = recordingFetch(() =>
            response(403, {
                body: '<Error><Code>AccessDenied</Code><Message>denied</Message></Error>',
            })
        )
        const s3 = client(fetch, true)
        let error: unknown
        try {
            await s3.putObject('a.bin', new Uint8Array([1]))
        } catch (cause) {
            error = cause
        }
        if (!(error instanceof Error)) throw error
        expect(error.message).toContain('HTTP 403 AccessDenied')
        expect(error.message).not.toContain(CREDENTIALS.secretAccessKey)
        expect(error.message).not.toContain('authorization')
    })

    it('reports bucket health without leaking credentials', async () => {
        const { fetch } = recordingFetch(() =>
            response(404, { body: '<Error><Code>NoSuchBucket</Code></Error>' })
        )
        const s3 = client(fetch, true)
        const health = await s3.checkHealth()
        expect(health.healthy).toBe(false)
        if (!health.healthy) {
            expect(health.reason).toContain('NoSuchBucket')
            expect(health.reason).not.toContain(CREDENTIALS.secretAccessKey)
        }
    })
})
