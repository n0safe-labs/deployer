import { describe, expect, it } from 'vitest'

import type { S3Fetch, S3FetchResponse } from '@deployer/capabilities'

import {
    buildBucketSessionPolicy,
    createMinioAdminClient,
} from './minio-admin.client'
import { MinioAdminRequestError } from './minio-admin.error'

const NOW = new Date('2026-01-02T03:04:05.000Z')
const ROOT = {
    accessKeyId: 'ROOTKEY',
    secretAccessKey: 'ROOTSECRET',
}

function response(status: number, body = ''): S3FetchResponse {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        text: () => Promise.resolve(body),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    }
}

function recordingFetch(handler: () => S3FetchResponse) {
    const calls: {
        url: string
        method: string
        body?: Uint8Array
        headers: Record<string, string>
    }[] = []
    const fetch: S3Fetch = (url, init) => {
        calls.push({
            url,
            method: init.method,
            body: init.body,
            headers: init.headers,
        })
        return Promise.resolve(handler())
    }
    return { fetch, calls }
}

const successXml =
    '<AssumeRoleResponse><AssumeRoleResult><Credentials>' +
    '<AccessKeyId>BUCKETKEY</AccessKeyId>' +
    '<SecretAccessKey>BUCKETSECRET</SecretAccessKey>' +
    '<SessionToken>SESSION</SessionToken>' +
    '<Expiration>2026-01-09T03:04:05Z</Expiration>' +
    '</Credentials></AssumeRoleResult></AssumeRoleResponse>'

describe('MinIO credential issuance', () => {
    it('mints a bucket-scoped STS credential with SigV4', async () => {
        const { fetch, calls } = recordingFetch(() => response(200, successXml))
        const client = createMinioAdminClient({
            backend: 'minio',
            endpoint: 'http://minio:9000',
            region: 'us-east-1',
            credentials: ROOT,
            fetch,
            now: () => NOW,
        })

        const issued = await client.issueBucketCredentials({
            bucketName: 'tenant-bucket',
            prefix: 'app',
        })

        expect(issued).toEqual({
            ok: true,
            policy: expect.stringContaining('arn:aws:s3:::tenant-bucket/app/*'),
            credentials: {
                accessKeyId: 'BUCKETKEY',
                secretAccessKey: 'BUCKETSECRET',
                sessionToken: 'SESSION',
                expiresAt: '2026-01-09T03:04:05Z',
            },
        })
        const call = calls[0]
        expect(call?.url).toContain('Action=AssumeRole')
        expect(call?.url).toContain('Version=2011-06-15')
        expect(call?.method).toBe('POST')
        expect(call?.headers.authorization).toContain(
            'Credential=ROOTKEY/20260102/us-east-1/sts/aws4_request'
        )
        expect(new TextDecoder().decode(call?.body)).toContain(
            'DurationSeconds=604800'
        )
        expect(call?.headers.authorization).not.toContain(ROOT.secretAccessKey)
    })

    it('refuses to fabricate credentials for external S3', async () => {
        const client = createMinioAdminClient({
            backend: 'external-s3',
            endpoint: 'https://s3.example.com',
            region: 'us-east-1',
            credentials: ROOT,
        })
        await expect(
            client.issueBucketCredentials({ bucketName: 'tenant-bucket' })
        ).resolves.toMatchObject({
            ok: false,
            unsupported: true,
            reason: expect.stringContaining('operator-managed'),
        })
    })

    it('refuses when the endpoint or root credential is absent', async () => {
        const noEndpoint = createMinioAdminClient({
            backend: 'minio',
            endpoint: null,
            region: 'us-east-1',
            credentials: ROOT,
        })
        await expect(
            noEndpoint.issueBucketCredentials({ bucketName: 'tenant-bucket' })
        ).resolves.toMatchObject({ ok: false, unsupported: true })

        const noCredentials = createMinioAdminClient({
            backend: 'minio',
            endpoint: 'http://minio:9000',
            region: 'us-east-1',
            credentials: null,
        })
        await expect(
            noCredentials.issueBucketCredentials({
                bucketName: 'tenant-bucket',
            })
        ).resolves.toMatchObject({ ok: false, unsupported: true })
    })

    it('reports a failed STS call with a bounded code and no secret', async () => {
        const { fetch } = recordingFetch(() =>
            response(403, '<Error><Code>AccessDenied</Code></Error>')
        )
        const client = createMinioAdminClient({
            backend: 'minio',
            endpoint: 'http://minio:9000',
            region: 'us-east-1',
            credentials: ROOT,
            fetch,
            now: () => NOW,
        })

        let error: unknown
        try {
            await client.issueBucketCredentials({ bucketName: 'tenant-bucket' })
        } catch (cause) {
            error = cause
        }
        expect(error).toBeInstanceOf(MinioAdminRequestError)
        if (!(error instanceof MinioAdminRequestError)) throw error
        expect(error.status).toBe(403)
        expect(error.code).toBe('AccessDenied')
        expect(error.message).not.toContain(ROOT.secretAccessKey)
    })

    it('reports revocation as unsupported instead of claiming success', async () => {
        const client = createMinioAdminClient({
            backend: 'minio',
            endpoint: 'http://minio:9000',
            region: 'us-east-1',
            credentials: ROOT,
        })
        await expect(
            client.revokeBucketCredentials({ accessKeyId: 'BUCKETKEY' })
        ).resolves.toMatchObject({ ok: false, unsupported: true })
    })
})

describe('bucket session policy', () => {
    it('limits object actions to the bucket and the prefix', () => {
        const policy = JSON.parse(
            buildBucketSessionPolicy('tenant-bucket', 'app')
        ) as {
            Statement: {
                Action: string[]
                Resource: string
                Condition?: { StringLike: { 's3:prefix': string[] } }
            }[]
        }
        expect(policy.Statement[0]?.Resource).toBe('arn:aws:s3:::tenant-bucket')
        expect(policy.Statement[0]?.Condition).toEqual({
            StringLike: { 's3:prefix': ['app/*'] },
        })
        expect(policy.Statement[1]?.Resource).toBe(
            'arn:aws:s3:::tenant-bucket/app/*'
        )
        expect(policy.Statement[1]?.Action).toContain('s3:GetObject')
        expect(policy.Statement[1]?.Action).toContain('s3:PutObject')
    })

    it('uses the whole bucket when there is no prefix', () => {
        const policy = buildBucketSessionPolicy('tenant-bucket', null)
        expect(policy).toContain('arn:aws:s3:::tenant-bucket/*')
        expect(policy).not.toContain('StringLike')
    })
})
