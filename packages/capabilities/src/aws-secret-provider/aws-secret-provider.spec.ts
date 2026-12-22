import { createHash, createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { parseSecretRef, resolveSecretRefs } from '../secret-ref/secret-ref'

import {
    AWS_ACCESS_KEY_ID_ENV,
    AWS_REGION_ENV,
    AWS_SECRET_ACCESS_KEY_ENV,
    awsCredentialsFromEnv,
    awsSecretConfigFromEnv,
    awsSecretProvider,
} from './aws-secret-provider'

import type {
    AwsCredentials,
    AwsFetch,
    AwsFetchResponse,
} from './aws-secret-provider'
import type { SecretProvider, SecretRef } from '../secret-ref/secret-ref'

const REGION = 'eu-west-1'
const ACCESS_KEY = 'AKIDEXAMPLE'
const SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'
const SESSION_TOKEN = 'session-token'
const ENDPOINT = 'https://secretsmanager.test'
const NOW = new Date('2026-01-02T03:04:05.000Z')
const SECRET_VALUE = 'p@ssw0rd-ünïcode'

const CREDENTIALS: AwsCredentials = {
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET_KEY,
}

function response(
    status: number,
    body: string,
    ok = status >= 200 && status < 300
): AwsFetchResponse {
    return { status, ok, text: () => Promise.resolve(body) }
}

function secretBody(secretString: string): string {
    return JSON.stringify({
        ARN: 'arn:aws:secretsmanager:eu-west-1:123:secret:prod/app',
        Name: 'prod/app',
        SecretString: secretString,
        VersionId: 'version-id',
    })
}

type Call = {
    readonly url: string
    readonly method: string
    readonly headers: Record<string, string>
    readonly body: string
}

function recordingFetch(
    handler: (call: Call) => AwsFetchResponse | Promise<AwsFetchResponse>
): { readonly fetch: AwsFetch; readonly calls: Call[] } {
    const calls: Call[] = []
    const fetch: AwsFetch = async (url, init) => {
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

function providerWith(
    fetch: AwsFetch,
    extra: Partial<Parameters<typeof awsSecretProvider>[0]> = {}
): SecretProvider {
    return awsSecretProvider({
        region: REGION,
        credentials: CREDENTIALS,
        fetch,
        endpoint: ENDPOINT,
        now: () => NOW,
        ...extra,
    })
}

function ref(version: string | null = null, key = 'prod/app'): SecretRef {
    return { provider: 'aws', key, version }
}

/** An independent SigV4 computation over Node crypto, used to pin the WebCrypto signature. */
function expectedAuthorization(options: {
    readonly url: string
    readonly headers: Record<string, string>
    readonly body: string
    readonly date: Date
    readonly credentials: AwsCredentials
}): string {
    const sha256 = (value: string): string =>
        createHash('sha256').update(value).digest('hex')
    const hmac = (key: string | Buffer, value: string): Buffer =>
        createHmac('sha256', key).update(value).digest()

    const amzDate = options.date
        .toISOString()
        .replace(/[:-]/g, '')
        .replace(/\.\d{3}Z$/, 'Z')
    const dateStamp = amzDate.slice(0, 8)
    const url = new URL(options.url)
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(options.headers)) {
        headers[name.toLowerCase()] = value
    }
    headers.host = url.host
    headers['x-amz-date'] = amzDate
    const token = options.credentials.sessionToken
    if (token !== undefined) headers['x-amz-security-token'] = token

    const names = Object.keys(headers).sort()
    const canonicalHeaders =
        names.map((name) => `${name}:${headers[name] ?? ''}`).join('\n') + '\n'
    const signedHeaders = names.join(';')
    const canonicalRequest = [
        'POST',
        url.pathname,
        '',
        canonicalHeaders,
        signedHeaders,
        sha256(options.body),
    ].join('\n')
    const scope = `${dateStamp}/${REGION}/secretsmanager/aws4_request`
    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        scope,
        sha256(canonicalRequest),
    ].join('\n')
    const signingKey = hmac(
        hmac(
            hmac(
                hmac(`AWS4${options.credentials.secretAccessKey}`, dateStamp),
                REGION
            ),
            'secretsmanager'
        ),
        'aws4_request'
    )
    const signature = hmac(signingKey, stringToSign).toString('hex')
    return (
        `AWS4-HMAC-SHA256 Credential=${options.credentials.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`
    )
}

describe('awsSecretProvider', () => {
    it('reads and parses a JSON field with a signed GetSecretValue POST', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(
                200,
                secretBody(JSON.stringify({ databasePassword: SECRET_VALUE }))
            )
        )

        await expect(
            providerWith(fetch).resolve(ref('databasePassword'))
        ).resolves.toBe(SECRET_VALUE)

        expect(calls).toHaveLength(1)
        const call = calls[0]
        expect(call?.url).toBe(`${ENDPOINT}/`)
        expect(call?.method).toBe('POST')
        expect(call?.body).toBe('{"SecretId":"prod/app"}')
        expect(call?.headers['content-type']).toBe('application/x-amz-json-1.1')
        expect(call?.headers['x-amz-target']).toBe(
            'secretsmanager.GetSecretValue'
        )
        expect(call?.headers['x-amz-date']).toBe('20260102T030405Z')
        expect(call?.headers.authorization).toContain(
            `Credential=${ACCESS_KEY}/20260102/${REGION}/secretsmanager/aws4_request`
        )
        expect(call?.headers.authorization).toContain(
            'SignedHeaders=content-type;host;x-amz-date;x-amz-target'
        )

        expect(call?.headers.authorization).toBe(
            expectedAuthorization({
                url: `${ENDPOINT}/`,
                headers: {
                    'content-type': 'application/x-amz-json-1.1',
                    'x-amz-target': 'secretsmanager.GetSecretValue',
                },
                body: '{"SecretId":"prod/app"}',
                date: NOW,
                credentials: CREDENTIALS,
            })
        )
    })

    it('signs the session token when one is configured', async () => {
        const credentials = { ...CREDENTIALS, sessionToken: SESSION_TOKEN }
        const { fetch, calls } = recordingFetch(() =>
            response(200, secretBody('{"value":"ok"}'))
        )
        const provider = providerWith(fetch, { credentials })

        await provider.resolve(ref('value'))

        const call = calls[0]
        expect(call?.headers['x-amz-security-token']).toBe(SESSION_TOKEN)
        expect(call?.headers.authorization).toContain(
            'content-type;host;x-amz-date;x-amz-security-token;x-amz-target'
        )
        expect(call?.headers.authorization).toBe(
            expectedAuthorization({
                url: `${ENDPOINT}/`,
                headers: {
                    'content-type': 'application/x-amz-json-1.1',
                    'x-amz-target': 'secretsmanager.GetSecretValue',
                },
                body: '{"SecretId":"prod/app"}',
                date: NOW,
                credentials,
            })
        )
    })

    it('returns the raw SecretString when no field is selected', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, secretBody('raw-token-value'))
        )

        await expect(providerWith(fetch).resolve(ref())).resolves.toBe(
            'raw-token-value'
        )
    })

    it('throws a missing-field error that names the secret and field', async () => {
        const { fetch } = recordingFetch(() =>
            response(
                200,
                secretBody(JSON.stringify({ password: SECRET_VALUE }))
            )
        )

        const error = await Promise.resolve(
            providerWith(fetch).resolve(ref('apiKey'))
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain("secret 'prod/app'")
        expect(message).toContain("has no field 'apiKey'")
        expect(message).not.toContain(SECRET_VALUE)
    })

    it('throws when a field selector is used on a non-JSON secret', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, secretBody('not-json'))
        )

        await expect(
            providerWith(fetch).resolve(ref('password'))
        ).rejects.toThrow('not valid JSON')
    })

    it('returns null for ResourceNotFoundException', async () => {
        const { fetch } = recordingFetch(() =>
            response(
                400,
                JSON.stringify({
                    __type: 'com.amazonaws.secretsmanager#ResourceNotFoundException',
                    message:
                        'Secrets Manager can not find the specified secret.',
                })
            )
        )

        await expect(
            providerWith(fetch).resolve(ref('password'))
        ).resolves.toBeNull()
        await expect(
            providerWith(fetch).exists?.(ref('password'))
        ).resolves.toBe(false)
    })

    it('throws an AccessDenied error with the status and type but no credentials', async () => {
        const { fetch } = recordingFetch(() =>
            response(
                403,
                JSON.stringify({
                    __type: 'AccessDeniedException',
                    message: 'User is not authorized to perform GetSecretValue',
                })
            )
        )

        const error = await Promise.resolve(
            providerWith(fetch).resolve(ref('password'))
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain("secret 'prod/app'")
        expect(message).toContain('HTTP 403')
        expect(message).toContain('AccessDeniedException')
        expect(message).toContain('not authorized')
        expect(message).not.toContain(ACCESS_KEY)
        expect(message).not.toContain(SECRET_KEY)
        expect(message).not.toContain(SESSION_TOKEN)
    })

    it('throws an actionable network error without credentials', async () => {
        const { fetch } = recordingFetch(() => {
            throw new TypeError('fetch failed')
        })

        const error = await Promise.resolve(
            providerWith(fetch).resolve(ref())
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain(
            "could not reach AWS Secrets Manager in 'eu-west-1'"
        )
        expect(message).toContain('fetch failed')
        expect(message).not.toContain(ACCESS_KEY)
        expect(message).not.toContain(SECRET_KEY)
    })

    it('refuses a binary secret instead of returning an empty value', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, JSON.stringify({ SecretBinary: 'AAAA' }))
        )

        await expect(providerWith(fetch).resolve(ref())).rejects.toThrow(
            'binary'
        )
    })

    it('answers exists from a GetSecretValue call', async () => {
        const { fetch } = recordingFetch((call) =>
            call.body.includes('missing')
                ? response(
                      400,
                      JSON.stringify({
                          __type: 'ResourceNotFoundException',
                      })
                  )
                : response(200, secretBody('present'))
        )
        const provider = providerWith(fetch)

        await expect(provider.exists?.(ref(null, 'present'))).resolves.toBe(
            true
        )
        await expect(provider.exists?.(ref(null, 'missing'))).resolves.toBe(
            false
        )
    })

    it('resolves through resolveSecretRefs like any other provider', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, secretBody(JSON.stringify({ token: 'aws-value' })))
        )
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://aws/prod/app#token' },
            [providerWith(fetch)]
        )

        expect(resolved.issues).toEqual([])
        expect(resolved.values).toEqual({ API_TOKEN: 'aws-value' })
    })

    it('requires a region, an access key and a secret key', () => {
        expect(() =>
            awsSecretProvider({
                region: '',
                credentials: CREDENTIALS,
            })
        ).toThrow(AWS_REGION_ENV)
        expect(() =>
            awsSecretProvider({
                region: REGION,
                credentials: { ...CREDENTIALS, accessKeyId: '' },
            })
        ).toThrow(AWS_ACCESS_KEY_ID_ENV)
        expect(() =>
            awsSecretProvider({
                region: REGION,
                credentials: { ...CREDENTIALS, secretAccessKey: ' ' },
            })
        ).toThrow(AWS_SECRET_ACCESS_KEY_ENV)
    })
})

describe('awsSecretConfigFromEnv', () => {
    it('reads the region, credentials and optional session token', () => {
        expect(
            awsSecretConfigFromEnv({
                AWS_REGION: REGION,
                AWS_ACCESS_KEY_ID: ACCESS_KEY,
                AWS_SECRET_ACCESS_KEY: SECRET_KEY,
                AWS_SESSION_TOKEN: SESSION_TOKEN,
            })
        ).toEqual({
            region: REGION,
            credentials: {
                accessKeyId: ACCESS_KEY,
                secretAccessKey: SECRET_KEY,
                sessionToken: SESSION_TOKEN,
            },
        })
    })

    it('omits an empty session token', () => {
        expect(
            awsCredentialsFromEnv({
                AWS_ACCESS_KEY_ID: ACCESS_KEY,
                AWS_SECRET_ACCESS_KEY: SECRET_KEY,
                AWS_SESSION_TOKEN: '  ',
            })
        ).toEqual({
            accessKeyId: ACCESS_KEY,
            secretAccessKey: SECRET_KEY,
        })
    })

    it.each([
        {},
        { AWS_REGION: REGION },
        { AWS_REGION: REGION, AWS_ACCESS_KEY_ID: ACCESS_KEY },
        { AWS_REGION: REGION, AWS_SECRET_ACCESS_KEY: SECRET_KEY },
        { AWS_ACCESS_KEY_ID: ACCESS_KEY, AWS_SECRET_ACCESS_KEY: SECRET_KEY },
    ])('returns null for a partial configuration %p', (source) => {
        expect(awsSecretConfigFromEnv(source)).toBeNull()
    })
})

describe('aws secret reference format', () => {
    it('uses the provider-defined label as the JSON field', () => {
        expect(parseSecretRef('secret://aws/prod/app')).toEqual({
            provider: 'aws',
            key: 'prod/app',
            version: null,
        })
        expect(
            parseSecretRef('secret://aws/prod/app#databasePassword')
        ).toEqual({
            provider: 'aws',
            key: 'prod/app',
            version: 'databasePassword',
        })
    })
})
