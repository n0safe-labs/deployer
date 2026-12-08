import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'

import { afterEach, describe, expect, it } from 'vitest'

import {
    RegistryApiClient,
    RegistryApiError,
    registryRepositoryName,
} from './registry-api.client'

type Handler = (
    request: IncomingMessage,
    response: ServerResponse
) => void | Promise<void>

type FakeRegistry = {
    baseUrl: string
    close: () => Promise<void>
}

const open: FakeRegistry[] = []

async function fakeRegistry(handler: Handler): Promise<FakeRegistry> {
    const server = createServer((request, response) => {
        Promise.resolve(handler(request, response)).catch((cause: unknown) => {
            response.statusCode = 500
            response.end(cause instanceof Error ? cause.message : String(cause))
        })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
        throw new Error('the fake registry did not bind a port')
    }
    const baseUrl = `http://127.0.0.1:${String(address.port)}`
    const fake = {
        baseUrl,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => {
                    if (error !== undefined) {
                        reject(error)
                        return
                    }
                    resolve()
                })
            }),
    }
    open.push(fake)
    return fake
}

afterEach(async () => {
    await Promise.all(open.splice(0).map((fake) => fake.close()))
})

function query(request: IncomingMessage): URLSearchParams {
    return new URL(request.url ?? '/', 'http://registry.test').searchParams
}

function json(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
}

const CREDENTIAL = { username: 'robot', password: 's3cret-token' }

describe('registryRepositoryName', () => {
    it('adds library/ for an official Docker Hub image and strips a pasted host', () => {
        expect(registryRepositoryName('docker.io', 'postgres')).toBe(
            'library/postgres'
        )
        expect(registryRepositoryName('docker.io', 'docker.io/acme/api')).toBe(
            'acme/api'
        )
        expect(registryRepositoryName('ghcr.io', 'ghcr.io/acme/api')).toBe(
            'acme/api'
        )
    })

    it('refuses a name that already carries a tag or digest', () => {
        expect(() =>
            registryRepositoryName('ghcr.io', 'acme/api:latest')
        ).toThrow(RegistryApiError)
        expect(() =>
            registryRepositoryName('ghcr.io', 'acme/api@sha256:abc')
        ).toThrow(RegistryApiError)
    })
})

describe('RegistryApiClient catalog', () => {
    it('pages with n/last and follows the Link header', async () => {
        const seen: string[] = []
        let baseUrl = ''
        const registry = await fakeRegistry((request, response) => {
            const params = query(request)
            seen.push(params.toString())
            if (params.get('n') !== '2') {
                json(response, 400, { error: 'n was not bounded' })
                return
            }
            if (params.get('last') === 'beta') {
                json(response, 200, { repositories: ['gamma'] })
                return
            }
            response.setHeader(
                'link',
                `<${baseUrl}/v2/_catalog?n=2&last=beta>; rel="next"`
            )
            json(response, 200, { repositories: ['alpha', 'beta'] })
        })
        baseUrl = registry.baseUrl
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })

        const first = await client.listRepositories({ limit: 2 })
        expect(first).toEqual({
            supported: true,
            repositories: ['alpha', 'beta'],
            nextCursor: 'beta',
        })
        const second = await client.listRepositories({
            cursor: 'beta',
            limit: 2,
        })
        expect(second).toEqual({
            supported: true,
            repositories: ['gamma'],
            nextCursor: null,
        })
        expect(seen).toHaveLength(2)
    })

    it('searches locally across pages and reports where the scan stopped', async () => {
        const registry = await fakeRegistry((request, response) => {
            const params = query(request)
            if (params.get('last') === 'acme/api-web') {
                json(response, 200, {
                    repositories: ['other/db', 'zebra/x'],
                })
                return
            }
            response.setHeader(
                'link',
                `<${registry.baseUrl}/v2/_catalog?n=100&last=acme/api-web>; rel="next"`
            )
            json(response, 200, {
                repositories: ['acme/api-core', 'acme/api-web'],
            })
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            baseUrl: registry.baseUrl,
        })

        const result = await client.searchRepositories({
            q: 'api',
            limit: 5,
        })
        expect(result).toMatchObject({
            supported: true,
            repositories: ['acme/api-core', 'acme/api-web'],
            scanned: 4,
        })
    })

    it('reports an unsupported catalog with the registry reason instead of an empty list', async () => {
        const registry = await fakeRegistry((_request, response) => {
            json(response, 404, { errors: [{ code: 'NOT_FOUND' }] })
        })
        const client = new RegistryApiClient({
            host: 'ghcr.io',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })
        const result = await client.listRepositories()
        expect(result.supported).toBe(false)
        if (!result.supported) {
            expect(result.reason).toContain('404')
            expect(result.reason).toContain('repository name')
        }
    })

    it('tells a bad credential apart from a hidden catalog', async () => {
        const registry = await fakeRegistry((request, response) => {
            if (request.url === '/v2/') {
                json(response, 200, {})
                return
            }
            response.writeHead(401, {
                'www-authenticate': 'Basic realm="registry.test"',
            })
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })
        const result = await client.listRepositories()
        expect(result.supported).toBe(false)
        if (!result.supported) expect(result.reason).toContain('401')
    })
})

describe('RegistryApiClient auth', () => {
    it('answers a bearer challenge and reuses the token for tags and manifests', async () => {
        let tokenRequests = 0
        const registry = await fakeRegistry((request, response) => {
            const authorization = request.headers.authorization ?? ''
            if (request.url?.startsWith('/token') === true) {
                tokenRequests += 1
                expect(authorization).toBe(
                    `Basic ${Buffer.from('robot:s3cret-token').toString('base64')}`
                )
                expect(query(request).get('service')).toBe('registry.test')
                expect(query(request).get('scope')).toBe(
                    'repository:acme/api:pull'
                )
                json(response, 200, { token: 'bearer-token' })
                return
            }
            if (authorization !== 'Bearer bearer-token') {
                response.writeHead(401, {
                    'www-authenticate': `Bearer realm="${registry.baseUrl}/token",service="registry.test"`,
                })
                response.end()
                return
            }
            if ((request.url ?? '').includes('/tags/list')) {
                json(response, 200, {
                    name: 'acme/api',
                    tags: ['v2', 'v1'],
                })
                return
            }
            if (request.method === 'HEAD') {
                response.writeHead(200, {
                    'content-type':
                        'application/vnd.docker.distribution.manifest.v2+json',
                    'content-length': '1234',
                    'docker-content-digest': `sha256:${'a'.repeat(64)}`,
                    'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT',
                })
                response.end()
                return
            }
            response.writeHead(405)
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })

        const tags = await client.listTags({
            repository: 'acme/api',
            limit: 10,
        })
        expect(tags.tags).toEqual(['v1', 'v2'])
        expect(tokenRequests).toBe(1)

        const manifest = await client.resolveManifest('acme/api', 'v1')
        expect(manifest).toEqual({
            digest: `sha256:${'a'.repeat(64)}`,
            mediaType: 'application/vnd.docker.distribution.manifest.v2+json',
            sizeBytes: 1234,
            updatedAt: '2026-12-01T10:00:00.000Z',
        })
        expect(tokenRequests).toBe(1)
    })

    it('reads a public image anonymously', async () => {
        let tokenAuthorization: string | undefined = 'unset'
        const registry = await fakeRegistry((request, response) => {
            if (request.url?.startsWith('/token') === true) {
                tokenAuthorization = request.headers.authorization
                json(response, 200, { access_token: 'anonymous-token' })
                return
            }
            if (request.headers.authorization !== 'Bearer anonymous-token') {
                response.writeHead(401, {
                    'www-authenticate': `Bearer realm="${registry.baseUrl}/token"`,
                })
                response.end()
                return
            }
            json(response, 200, { name: 'library/nginx', tags: ['latest'] })
        })
        const client = new RegistryApiClient({
            host: 'docker.io',
            credential: null,
            baseUrl: registry.baseUrl,
        })

        const page = await client.listTags({ repository: 'library/nginx' })
        expect(page.tags).toEqual(['latest'])
        expect(tokenAuthorization).toBeUndefined()
    })

    it('fails a private registry when no credential is stored', async () => {
        const registry = await fakeRegistry((_request, response) => {
            response.writeHead(401, {
                'www-authenticate': 'Basic realm="registry.test"',
            })
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: null,
            baseUrl: registry.baseUrl,
        })
        await expect(
            client.listTags({ repository: 'acme/api' })
        ).rejects.toMatchObject({ kind: 'unauthorized' })
    })

    it('maps a refused Basic credential to unauthorized without echoing the password', async () => {
        const registry = await fakeRegistry((_request, response) => {
            response.writeHead(401, {
                'www-authenticate': 'Basic realm="registry.test"',
            })
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })
        try {
            await client.listTags({ repository: 'acme/api' })
            throw new Error('the request should have failed')
        } catch (cause) {
            expect(cause).toBeInstanceOf(RegistryApiError)
            if (cause instanceof RegistryApiError) {
                expect(cause.kind).toBe('unauthorized')
                expect(cause.message).not.toContain('s3cret-token')
            }
        }
    })
})

describe('RegistryApiClient probe', () => {
    it('proves the credential through the Bearer challenge', async () => {
        const calls: string[] = []
        const registry = await fakeRegistry((request, response) => {
            calls.push(request.url ?? '')
            const authorization = request.headers.authorization ?? ''
            if (request.url?.startsWith('/token') === true) {
                expect(authorization).toBe(
                    `Basic ${Buffer.from('robot:s3cret-token').toString('base64')}`
                )
                json(response, 200, { token: 'probe-token' })
                return
            }
            if (authorization === 'Bearer probe-token') {
                response.writeHead(200)
                response.end()
                return
            }
            response.writeHead(401, {
                'www-authenticate': `Bearer realm="${registry.baseUrl}/token",service="registry.test"`,
            })
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })

        await expect(client.probe()).resolves.toEqual({
            reachable: true,
            status: 200,
            detail: null,
        })
        expect(calls).toHaveLength(3)
    })

    it('reports a refused credential as data, without echoing it', async () => {
        const registry = await fakeRegistry((_request, response) => {
            response.writeHead(401, {
                'www-authenticate': 'Basic realm="registry.test"',
            })
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            credential: CREDENTIAL,
            baseUrl: registry.baseUrl,
        })

        const result = await client.probe()
        expect(result).toEqual({
            reachable: false,
            status: 401,
            detail: 'registry rejected the credential (401)',
        })
        expect(result.detail).not.toContain('s3cret-token')
    })
})

describe('RegistryApiClient tags and manifests', () => {
    it('sorts lexically, bounds the page and returns a cursor', async () => {
        const registry = await fakeRegistry((_request, response) => {
            json(response, 200, {
                name: 'acme/api',
                tags: ['v10', 'v2', 'v1', 'v3', 'latest'],
            })
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            baseUrl: registry.baseUrl,
        })
        const page = await client.listTags({
            repository: 'acme/api',
            limit: 2,
        })
        expect(page.tags).toEqual(['latest', 'v1'])
        expect(page.nextCursor).toBe('v1')
    })

    it('maps a missing repository to not_found and a broken registry to unavailable', async () => {
        let failWith = 404
        const registry = await fakeRegistry((_request, response) => {
            response.writeHead(failWith)
            response.end()
        })
        const client = new RegistryApiClient({
            host: 'registry.test',
            baseUrl: registry.baseUrl,
        })
        await expect(
            client.listTags({ repository: 'acme/missing' })
        ).rejects.toMatchObject({ kind: 'not_found' })

        failWith = 500
        await expect(
            client.resolveManifest('acme/api', 'v1')
        ).rejects.toMatchObject({ kind: 'unavailable' })
    })
})
