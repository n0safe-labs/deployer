import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { S3Fetch, S3FetchResponse } from '@deployer/capabilities'

import { BackupDestination } from './backup-destination.service'

const SHA = 'c'.repeat(64)

type RecordedRequest = {
    readonly url: string
    readonly method: string
}

type FakeResponse = {
    readonly status: number
    readonly headers?: Record<string, string>
    readonly body?: string
}

function responseOf(input: FakeResponse): S3FetchResponse {
    const headers = new Map(
        Object.entries(input.headers ?? {}).map(([name, value]) => [
            name.toLowerCase(),
            value,
        ])
    )
    return {
        ok: input.status >= 200 && input.status < 300,
        status: input.status,
        headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
        text: () => Promise.resolve(input.body ?? ''),
        arrayBuffer: () =>
            Promise.resolve(
                new TextEncoder().encode(input.body ?? '').buffer
            ),
    }
}

/**
 * A fake S3 transport: it records every request and answers from a router, so
 * the destination service's real SigV4/URL construction is exercised without
 * any network.
 */
function fakeS3(route: (url: string, method: string) => FakeResponse): {
    readonly fetch: S3Fetch
    readonly calls: RecordedRequest[]
} {
    const calls: RecordedRequest[] = []
    const fetch: S3Fetch = (url, init) => {
        calls.push({ url, method: init.method })
        return Promise.resolve(responseOf(route(url, init.method)))
    }
    return { fetch, calls }
}

function makeDestination(
    env: Record<string, string>,
    s3: { readonly fetch: S3Fetch }
) {
    return new BackupDestination.live(
        { get: (key: string) => env[key] } as never,
        s3.fetch
    )
}

const PRIMARY_ENV = {
    BACKUP_S3_ENDPOINT: 'https://primary.example.com',
    BACKUP_S3_REGION: 'eu-west-1',
    BACKUP_S3_BUCKET: 'primary-bucket',
    BACKUP_S3_ACCESS_KEY_ID: 'PrimaryKey',
    BACKUP_S3_SECRET_ACCESS_KEY: 'primary-secret',
    BACKUP_S3_FORCE_PATH_STYLE: 'true',
}

const SECONDARY_ENV = {
    BACKUP_S3_SECONDARY_ENDPOINT: 'https://secondary.example.com',
    BACKUP_S3_SECONDARY_REGION: 'eu-central-1',
    BACKUP_S3_SECONDARY_BUCKET: 'secondary-bucket',
    BACKUP_S3_SECONDARY_ACCESS_KEY_ID: 'SecondaryKey',
    BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY: 'secondary-secret',
    BACKUP_S3_SECONDARY_FORCE_PATH_STYLE: 'true',
}

describe('per-destination health', () => {
    it('reports primary and secondary health independently', async () => {
        const s3 = fakeS3((url) => {
            if (url.includes('primary.example.com')) {
                return { status: 200 }
            }
            return {
                status: 503,
                body: '<Error><Code>ServiceUnavailable</Code><Message>down</Message></Error>',
            }
        })
        const destination = makeDestination(
            { ...PRIMARY_ENV, ...SECONDARY_ENV },
            s3
        )

        const primary = await Effect.runPromise(destination.status())
        const secondary = await Effect.runPromise(destination.secondaryStatus())

        expect(primary).toMatchObject({
            configured: true,
            healthy: true,
            bucket: 'primary-bucket',
        })
        expect(secondary).toMatchObject({
            configured: true,
            healthy: false,
            bucket: 'secondary-bucket',
        })
        expect(secondary.reason).toContain('ServiceUnavailable')
        expect(s3.calls.map((call) => call.url)).toEqual(
            expect.arrayContaining([
                'https://primary.example.com/primary-bucket',
                'https://secondary.example.com/secondary-bucket',
            ])
        )
    })

    it('does not disable the primary when the secondary is misconfigured', async () => {
        const s3 = fakeS3(() => ({ status: 200 }))
        const destination = makeDestination(
            {
                ...PRIMARY_ENV,
                BACKUP_S3_SECONDARY_ENDPOINT: 'https://secondary.example.com',
                BACKUP_S3_SECONDARY_BUCKET: 'secondary-bucket',
            },
            s3
        )

        const primary = await Effect.runPromise(destination.status())
        const secondary = await Effect.runPromise(destination.secondaryStatus())

        expect(primary.configured).toBe(true)
        expect(secondary).toMatchObject({
            configured: false,
            misconfigured: true,
        })
        expect(secondary.reason).toContain('BACKUP_S3_SECONDARY_REGION')
        expect(secondary.reason).toContain(
            'BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY'
        )
    })
})

describe('per-destination uploads', () => {
    it('uploads to the secondary bucket and verifies against its own HEAD', async () => {
        const s3 = fakeS3((url, method): FakeResponse => {
            if (method === 'PUT') {
                return {
                    status: 200,
                    headers: { etag: '"secondary-etag"' },
                }
            }
            if (method === 'HEAD') {
                return {
                    status: 200,
                    headers: {
                        'content-length': '4',
                        etag: '"secondary-etag"',
                        'x-amz-meta-sha256': SHA,
                    },
                }
            }
            return { status: 404 }
        })
        const destination = makeDestination(
            { ...PRIMARY_ENV, ...SECONDARY_ENV },
            s3
        )

        const result = await Effect.runPromise(
            destination.upload(
                {
                    key: 'platform-db/id.dump',
                    body: new Uint8Array([1, 2, 3, 4]),
                    sha256: SHA,
                    contentType: 'application/octet-stream',
                },
                'secondary'
            )
        )

        expect(result.destination).toBe(
            's3://secondary-bucket/deployer-backups'
        )
        expect(result.verification.status).toBe('ok')
        expect(s3.calls.map((call) => call.url)).toEqual([
            'https://secondary.example.com/secondary-bucket/deployer-backups/platform-db/id.dump',
            'https://secondary.example.com/secondary-bucket/deployer-backups/platform-db/id.dump',
        ])
    })

    it('keeps a primary upload on the primary bucket', async () => {
        const s3 = fakeS3((_url, method): FakeResponse =>
            method === 'PUT'
                ? { status: 200, headers: { etag: '"primary-etag"' } }
                : {
                      status: 200,
                      headers: {
                          'content-length': '4',
                          etag: '"primary-etag"',
                          'x-amz-meta-sha256': SHA,
                      },
                  }
        )
        const destination = makeDestination(
            { ...PRIMARY_ENV, ...SECONDARY_ENV },
            s3
        )

        const result = await Effect.runPromise(
            destination.upload({
                key: 'platform-db/id.dump',
                body: new Uint8Array([1, 2, 3, 4]),
                sha256: SHA,
                contentType: 'application/octet-stream',
            })
        )

        expect(result.destination).toBe('s3://primary-bucket/deployer-backups')
        expect(s3.calls[0]?.url).toBe(
            'https://primary.example.com/primary-bucket/deployer-backups/platform-db/id.dump'
        )
    })
})
