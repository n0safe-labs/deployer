import { describe, expect, it } from 'vitest'

import { parseDeployerConfig } from '../parse'

import {
    fetchFlyLiveImport,
    fetchHerokuLiveImport,
    fetchRenderLiveImport,
    fetchVercelLiveImport,
} from './live'

import {
    LiveImportError,
    importDeployerConfig,
    parseToml,
    type LiveFetch,
    type LiveFetchInit,
} from './index'

type FakeReply = {
    readonly status?: number
    readonly statusText?: string
    readonly body?: unknown
    readonly text?: string
}

function fakeFetch(handler: (url: string) => FakeReply) {
    const calls: { readonly url: string; readonly init: LiveFetchInit }[] = []
    const fetch: LiveFetch = (url, init) => {
        calls.push({ url, init })
        const reply = handler(url)
        const status = reply.status ?? 200
        const body =
            reply.text ??
            JSON.stringify(reply.body === undefined ? null : reply.body)
        return Promise.resolve({
            ok: status >= 200 && status < 300,
            status,
            statusText: reply.statusText ?? 'OK',
            text: () => Promise.resolve(body),
        })
    }
    return { fetch, calls }
}

function serviceOf(
    result: ReturnType<typeof importDeployerConfig>,
    name: string
) {
    for (const project of result.config.projects) {
        for (const group of project.groups) {
            for (const candidate of group.services) {
                if (candidate.name === name) return candidate
            }
        }
    }
    throw new Error(`service ${name} was not imported`)
}

const NOW = () => new Date('2026-12-09T10:00:00.000Z')

describe('Heroku live client', () => {
    it('reads apps/formation/config-vars/addons with the right headers', async () => {
        const { fetch, calls } = fakeFetch((url) => {
            if (url.endsWith('/apps')) {
                return {
                    body: [
                        {
                            name: 'acme',
                            description: 'Storefront',
                            repository: 'https://github.com/acme/store',
                        },
                    ],
                }
            }
            if (url.endsWith('/formation')) {
                return {
                    body: [{ type: 'web', quantity: 2, size: 'standard-2x' }],
                }
            }
            if (url.endsWith('/config-vars')) {
                return {
                    body: {
                        NODE_ENV: 'production',
                        SESSION_SECRET: 'should-not-leak',
                    },
                }
            }
            if (url.endsWith('/addons')) {
                return {
                    body: [{ plan: { name: 'heroku-postgresql:standard-0' } }],
                }
            }
            return { status: 404, body: {} }
        })
        const { result } = await fetchHerokuLiveImport({
            token: 'heroku-token',
            appName: 'acme',
            fetch,
            now: NOW,
        })
        expect(calls[0]?.url).toBe('https://api.heroku.com/apps')
        expect(calls[0]?.init.headers.Authorization).toBe('Bearer heroku-token')
        expect(calls[0]?.init.headers.Accept).toContain(
            'application/vnd.heroku+json'
        )
        const web = serviceOf(result, 'acme')
        expect(web.replicas).toBe(2)
        expect(web.resources).toEqual({ memory: '1g' })
        expect(result.yaml).not.toContain('should-not-leak')
        expect(result.yaml).not.toContain('should-not-leak-either')
        expect(
            web.environmentVariables?.find(
                (variable) => variable.key === 'SESSION_SECRET'
            )
        ).toEqual({
            key: 'SESSION_SECRET',
            value: 'IMPORT_NEEDS_VALUE',
            secret: true,
        })
        expect(
            result.warnings.some((warning) => warning.code === 'heroku/addon')
        ).toBe(true)
        expect(result.warnings[0]?.code).toBe('heroku/live-read')
        expect(parseDeployerConfig(result.yaml).kind).toBe('DeployerConfig')
    })

    it('fails clearly on a rejected token without retrying or leaking it', async () => {
        const { fetch, calls } = fakeFetch(() => ({
            status: 401,
            statusText: 'Unauthorized',
        }))
        await expect(
            fetchHerokuLiveImport({
                token: 'super-secret-token',
                fetch,
                now: NOW,
            })
        ).rejects.toMatchObject({
            name: 'LiveImportError',
            status: 401,
        })
        expect(calls).toHaveLength(1)
        try {
            await fetchHerokuLiveImport({
                token: 'super-secret-token',
                fetch,
                now: NOW,
            })
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(LiveImportError)
            expect(String(error)).toContain('rejected the token')
            expect(String(error)).not.toContain('super-secret-token')
        }
    })
})

describe('Render live client', () => {
    it('pages services with the cursor and reads env vars/disks', async () => {
        const { fetch, calls } = fakeFetch((url) => {
            if (url === 'https://api.render.com/v1/services?limit=100') {
                return {
                    body: [
                        {
                            service: {
                                id: 'srv-1',
                                name: 'web',
                                type: 'web_service',
                                repo: 'https://github.com/acme/web',
                                branch: 'main',
                                serviceDetails: {
                                    env: 'node',
                                    healthCheckPath: '/healthz',
                                    numInstances: 1,
                                    envSpecificDetails: {
                                        buildCommand: 'npm ci',
                                        startCommand: 'npm start',
                                    },
                                },
                            },
                            cursor: 'next-page',
                        },
                    ],
                }
            }
            if (url.includes('cursor=next-page')) {
                return {
                    body: [
                        {
                            service: {
                                id: 'srv-2',
                                name: 'docs',
                                type: 'static_site',
                                repo: 'https://github.com/acme/docs',
                                serviceDetails: { env: 'static' },
                            },
                            cursor: null,
                        },
                    ],
                }
            }
            if (url.endsWith('/services/srv-1/env-vars')) {
                return {
                    body: [
                        {
                            envVar: {
                                key: 'API_TOKEN',
                                value: 'should-not-leak',
                                isSecret: true,
                            },
                        },
                        { envVar: { key: 'NODE_ENV', value: 'production' } },
                        {
                            envVar: {
                                key: 'PLAIN_NAME',
                                value: 'should-not-leak-either',
                                isSecret: true,
                            },
                        },
                    ],
                }
            }
            if (url.endsWith('/services/srv-1/disks')) {
                return {
                    body: [
                        {
                            disk: {
                                name: 'data',
                                mountPath: '/data',
                                sizeGB: 1,
                            },
                        },
                    ],
                }
            }
            if (url.endsWith('/services/srv-2/env-vars')) {
                return { body: [] }
            }
            if (url.endsWith('/services/srv-2/disks')) {
                return { body: [] }
            }
            return { status: 404, body: {} }
        })
        const { result } = await fetchRenderLiveImport({
            token: 'render-token',
            fetch,
            now: NOW,
        })
        expect(
            calls.some((call) => call.url.includes('cursor=next-page'))
        ).toBe(true)
        const web = serviceOf(result, 'web')
        expect(web.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/web',
            branch: 'main',
        })
        expect(web.healthCheck).toEqual({ path: '/healthz' })
        expect(web.resources).toEqual({ storage: '1g' })
        expect(result.yaml).not.toContain('should-not-leak')
        expect(result.yaml).not.toContain('should-not-leak-either')
        expect(result.needsValue.map((entry) => entry.key)).toContain(
            'API_TOKEN'
        )
        expect(serviceOf(result, 'docs').builder).toBe('static')
        expect(parseDeployerConfig(result.yaml).kind).toBe('DeployerConfig')
    })

    it('redacts the token from an API error body', async () => {
        const token = 'render-super-secret'
        const { fetch } = fakeFetch(() => ({
            status: 500,
            statusText: 'Internal Server Error',
            text: `upstream failed with ${token}`,
        }))
        try {
            await fetchRenderLiveImport({
                token,
                fetch,
                now: NOW,
                maxRetries: 0,
            })
            throw new Error('expected a failure')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(LiveImportError)
            expect(String(error)).toContain('[redacted]')
            expect(String(error)).not.toContain(token)
        }
    })
})

describe('Vercel live client', () => {
    it('reads the project env and redacts secret values', async () => {
        const { fetch, calls } = fakeFetch((url) => {
            if (
                url.startsWith('https://api.vercel.com/v9/projects?limit=100')
            ) {
                return {
                    body: {
                        projects: [
                            {
                                id: 'prj_1',
                                name: 'site',
                                framework: 'nextjs',
                                link: {
                                    type: 'github',
                                    org: 'acme',
                                    repo: 'site',
                                },
                            },
                        ],
                        pagination: {},
                    },
                }
            }
            if (url.endsWith('/v9/projects/prj_1/env')) {
                return {
                    body: {
                        envs: [
                            {
                                key: 'NODE_ENV',
                                value: 'production',
                                type: 'plain',
                                target: ['production'],
                            },
                            {
                                key: 'API_TOKEN',
                                value: 'should-not-leak',
                                type: 'secret',
                                target: ['production'],
                            },
                            {
                                key: 'VERCEL_URL',
                                value: 'https://x.vercel.app',
                                type: 'system',
                            },
                        ],
                    },
                }
            }
            return { status: 404, body: {} }
        })
        const { result } = await fetchVercelLiveImport({
            token: 'vercel-token',
            appName: 'site',
            fetch,
            now: NOW,
        })
        const service = serviceOf(result, 'site')
        expect(service.source).toEqual({
            type: 'git',
            repository: 'https://github.com/acme/site',
        })
        expect(service.builder).toBe('auto')
        expect(service.environmentVariables).toEqual([
            { key: 'NODE_ENV', value: 'production', secret: false },
            {
                key: 'API_TOKEN',
                value: 'IMPORT_NEEDS_VALUE',
                secret: true,
            },
        ])
        expect(result.yaml).not.toContain('should-not-leak')
        expect(result.yaml).not.toContain('should-not-leak-either')
        expect(
            result.warnings.some(
                (warning) => warning.code === 'vercel/env-skipped'
            )
        ).toBe(true)
        expect(calls[0]?.init.headers.Authorization).toBe('Bearer vercel-token')
        expect(parseDeployerConfig(result.yaml).kind).toBe('DeployerConfig')
    })
})

describe('Fly live client', () => {
    it('reads machines and secret names, never secret values', async () => {
        const machineConfig = {
            image: 'registry.fly.io/acme:latest',
            env: { NODE_ENV: 'production' },
            services: [
                {
                    internal_port: 8080,
                    protocol: 'tcp',
                    ports: [{ port: 80 }],
                },
            ],
            guest: { memory_mb: 512, cpus: 2, cpu_kind: 'shared' },
            mounts: [{ volume: 'data', path: '/data' }],
        }
        const { fetch, calls } = fakeFetch((url) => {
            if (url === 'https://api.machines.dev/v1/apps') {
                return { body: { apps: [{ name: 'acme' }] } }
            }
            if (url.endsWith('/apps/acme/machines')) {
                return {
                    body: {
                        machines: [
                            { id: 'm1', region: 'iad', config: machineConfig },
                            { id: 'm2', region: 'iad', config: machineConfig },
                        ],
                    },
                }
            }
            if (url.endsWith('/apps/acme/secrets')) {
                return {
                    body: {
                        secrets: [
                            { name: 'API_TOKEN' },
                            { name: 'DATABASE_URL' },
                        ],
                    },
                }
            }
            return { status: 404, body: {} }
        })
        const { result } = await fetchFlyLiveImport({
            token: 'fly-token',
            fetch,
            now: NOW,
        })
        const app = serviceOf(result, 'acme')
        expect(app.source).toEqual({
            type: 'image',
            image: 'registry.fly.io/acme:latest',
        })
        expect(app.port).toBe(8080)
        expect(app.replicas).toBe(2)
        expect(app.resources).toEqual({ memory: '512m', cpu: '2' })
        expect(result.needsValue.map((entry) => entry.key)).toEqual(
            expect.arrayContaining(['API_TOKEN', 'DATABASE_URL'])
        )
        expect(
            result.warnings.some((warning) => warning.code === 'fly/volume')
        ).toBe(true)
        expect(calls.at(-1)?.init.headers.Authorization).toBe(
            'Bearer fly-token'
        )
        expect(parseDeployerConfig(result.yaml).kind).toBe('DeployerConfig')
    })
})

describe('TOML parser used by the Fly importer', () => {
    it('rejects an unsupported feature with a line/column issue', () => {
        expect(() => parseToml('a = 2026-12-09')).toThrow()
        try {
            parseToml('a = 2026-12-09')
        } catch (error: unknown) {
            const issue = (
                error as { issues?: { line: number; column: number }[] }
            ).issues?.[0]
            expect(issue?.line).toBe(1)
            expect(issue?.column).toBeGreaterThan(0)
        }
    })
})
