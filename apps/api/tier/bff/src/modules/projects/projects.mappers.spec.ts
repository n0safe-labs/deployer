import { describe, expect, it } from 'vitest'

import type { EnvironmentVariableEntry } from '@deployer/project-contracts/modules/project/environment-variables/shared'

import {
    buildMembers,
    buildServiceCreate,
    configString,
    hasServiceSource,
    latestPerService,
    toProjectListQuery,
    toProjectVariable,
} from './projects.mappers'

describe('toProjectListQuery', () => {
    it('applies the defaults, omits an empty search, and hides archived projects', () => {
        expect(toProjectListQuery({ search: '  ' })).toEqual({
            limit: 20,
            offset: 0,
            sortBy: 'updatedAt',
            sortDirection: 'desc',
            filter: { archived: { operator: 'eq', value: false } },
        })
    })

    it('turns a search into a name filter alongside the archived filter', () => {
        expect(
            toProjectListQuery({ search: 'api', sortBy: 'name' })
        ).toMatchObject({
            sortBy: 'name',
            filter: {
                archived: { operator: 'eq', value: false },
                name: { operator: 'ilike', value: 'api' },
            },
        })
    })

    it('opts into archived rows only when asked', () => {
        expect(toProjectListQuery({ archived: true }).filter).toEqual({
            archived: { operator: 'eq', value: true },
        })
        expect(toProjectListQuery({ archived: false }).filter).toEqual({
            archived: { operator: 'eq', value: false },
        })
    })
})

describe('toProjectVariable', () => {
    /** One stored row; a test overrides only the field it is about. */
    const stored = (
        overrides: Partial<EnvironmentVariableEntry> = {}
    ): EnvironmentVariableEntry => ({
        id: 'v1',
        serviceId: null,
        key: 'DATABASE_URL',
        isSecret: false,
        value: 'postgres://db/app',
        ref: 'env:v1',
        masked: 'postgres://db/app',
        hasValue: true,
        description: null,
        previewValue: null,
        hasPreviewValue: false,
        isPreview: false,
        isDynamic: false,
        template: null,
        resolutionStatus: 'resolved',
        resolutionError: null,
        lastResolved: null,
        references: [],
        maskedResolved: null,
        hasResolvedValue: false,
        secretVersion: 1,
        previousVersion: null,
        hasPreviousValue: false,
        rotationPending: false,
        rotatedAt: null,
        scanFindings: [],
        valueRedacted: false,
        ...overrides,
    })

    it('maps a fixed variable unchanged', () => {
        expect(toProjectVariable(stored())).toEqual({
            id: 'v1',
            serviceId: null,
            key: 'DATABASE_URL',
            isSecret: false,
            value: 'postgres://db/app',
            masked: 'postgres://db/app',
            hasValue: true,
            description: null,
            previewOnly: false,
            isDynamic: false,
            template: null,
            resolutionStatus: 'resolved',
            resolutionError: null,
            lastResolved: null,
            references: [],
            maskedResolved: null,
            hasResolvedValue: false,
            secretVersion: 1,
            previousVersion: null,
            hasPreviousValue: false,
            rotationPending: false,
            rotatedAt: null,
            scanFindings: [],
            valueRedacted: false,
        })
    })

    it('never derives a resolved value for a secret dynamic row', () => {
        const mapped = toProjectVariable(
            stored({
                key: 'API_TOKEN',
                isSecret: true,
                value: null,
                masked: '***',
                isDynamic: true,
                template: '${project.API_TOKEN}',
                resolutionStatus: 'resolved',
                lastResolved: '2026-01-02T00:00:00.000Z',
                references: [
                    {
                        type: 'project',
                        id: 'p1',
                        property: 'API_TOKEN',
                        path: 'project.API_TOKEN',
                    },
                ],
                maskedResolved: '***',
                hasResolvedValue: true,
            })
        )
        expect(mapped.value).toBeNull()
        expect(mapped.template).toBe('${project.API_TOKEN}')
        expect(mapped.maskedResolved).toBe('***')
        expect(mapped.hasResolvedValue).toBe(true)
        expect('resolvedValue' in mapped).toBe(false)
    })

    it('carries a failed resolution and its references', () => {
        const mapped = toProjectVariable(
            stored({
                key: 'DATABASE_URL',
                isDynamic: true,
                template: 'postgres://${db.DATABASE_HOST}/app',
                resolutionStatus: 'failed',
                resolutionError: 'DATABASE_HOST is missing from db',
                lastResolved: null,
                references: [
                    {
                        type: 'service',
                        id: 'svc-db',
                        property: 'DATABASE_HOST',
                        path: 'db.DATABASE_HOST',
                    },
                ],
                maskedResolved: null,
                hasResolvedValue: false,
            })
        )
        expect(mapped).toMatchObject({
            isDynamic: true,
            resolutionStatus: 'failed',
            resolutionError: 'DATABASE_HOST is missing from db',
            lastResolved: null,
            maskedResolved: null,
            hasResolvedValue: false,
        })
        expect(mapped.references).toEqual([
            {
                type: 'service',
                id: 'svc-db',
                property: 'DATABASE_HOST',
                path: 'db.DATABASE_HOST',
            },
        ])
    })

    it('derives previewOnly from isPreview', () => {
        expect(toProjectVariable(stored()).previewOnly).toBe(false)
        expect(toProjectVariable(stored({ isPreview: true })).previewOnly).toBe(
            true
        )
    })
})

describe('latestPerService', () => {
    it('keeps the newest release of each service', () => {
        const map = latestPerService([
            {
                id: 'a',
                serviceId: 's1',
                status: 'failed',
                createdAt: '2026-01-01T00:00:00Z',
            },
            {
                id: 'b',
                serviceId: 's1',
                status: 'success',
                createdAt: '2026-01-02T00:00:00Z',
            },
            {
                id: 'c',
                serviceId: 's2',
                status: 'building',
                createdAt: '2026-01-01T00:00:00Z',
            },
        ])
        expect(map.get('s1')?.id).toBe('b')
        expect(map.get('s2')?.id).toBe('c')
    })
})

describe('buildMembers', () => {
    const project = { ownerId: 'u1', createdAt: '2026-01-01T00:00:00Z' }

    it('adds the owner, who has no collaborator row', () => {
        const rows = buildMembers(
            project,
            [
                {
                    userId: 'u2',
                    role: 'member',
                    invitedAt: '2026-01-02T00:00:00Z',
                    acceptedAt: null,
                },
            ],
            [{ id: 'u1', name: 'Ada', email: 'ada@example.com' }]
        )
        expect(rows.map((r) => r.userId)).toEqual(['u1', 'u2'])
        expect(rows[0]).toMatchObject({
            isOwner: true,
            name: 'Ada',
            state: 'active',
        })
        expect(rows[1]).toMatchObject({
            isOwner: false,
            name: null,
            state: 'pending',
        })
    })

    it('does not list the owner twice after a transfer', () => {
        const rows = buildMembers(
            project,
            [
                {
                    userId: 'u1',
                    role: 'owner',
                    invitedAt: '2026-01-01T00:00:00Z',
                    acceptedAt: '2026-01-01T00:00:00Z',
                },
            ],
            null
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.name).toBeNull()
    })
})

describe('buildServiceCreate', () => {
    it('builds a git service with the manual runner', () => {
        const input = buildServiceCreate('p1', {
            name: ' api ',
            source: 'git',
            repositoryUrl: 'https://example.com/r.git',
            port: 3000,
            healthCheckPath: '/health',
        })
        expect(input).toMatchObject({
            projectId: 'p1',
            name: 'api',
            providerId: 'github',
            builderId: 'manual',
            port: 3000,
            healthCheckPath: '/health',
        })
        expect(configString(input.providerConfig, 'sourceUrl')).toBe(
            'https://example.com/r.git'
        )
        expect(configString(input.providerConfig, 'branch')).toBe('main')
    })

    it('builds an image service that stores the reference', () => {
        const input = buildServiceCreate('p1', {
            name: 'db',
            source: 'image',
            image: 'redis:7',
        })
        expect(input.providerId).toBe('container-registry')
        expect(configString(input.providerConfig, 'image')).toBe('redis:7')
    })

    it('persists the chosen git provider and keeps the github default', () => {
        for (const provider of [
            'github',
            'gitlab',
            'bitbucket',
            'gitea',
        ] as const) {
            const input = buildServiceCreate('p1', {
                name: 'api',
                source: 'git',
                provider,
                providerAppId: 'legacy-1',
                repositoryUrl: 'https://example.com/r.git',
            })
            expect(input.providerId).toBe(provider)
            expect(
                (input.providerConfig as Record<string, unknown>).providerAppId
            ).toBe('legacy-1')
        }
    })

    it('forwards the service file overlays (FEAT-046)', () => {
        const patches = [{ path: 'default.conf', content: 'server {}\n' }]
        const input = buildServiceCreate('p1', {
            name: 'edge',
            source: 'image',
            image: 'nginx:1',
            patches,
        })
        expect(input.patches).toEqual(patches)
    })

    it('stores the kind, start command, limits and restart policy', () => {
        const input = buildServiceCreate('p1', {
            name: 'jobs',
            source: 'image',
            image: 'org/jobs:1',
            kind: 'worker',
            startCommand: ' node worker.js ',
            memoryLimit: '512m',
            cpuLimit: '0.5',
            restartPolicy: 'on-failure',
        })
        expect(input).toMatchObject({
            type: 'worker',
            resourceLimits: { memory: '512m', cpu: '0.5' },
            restartPolicy: { condition: 'on-failure' },
            builderConfig: { startCommand: 'node worker.js' },
        })
    })

    it('stores a pod on the compose runner, keeping the registry image', () => {
        const input = buildServiceCreate('p1', {
            name: 'redis-pod',
            source: 'image',
            image: 'redis:7-alpine',
            port: 6379,
            sidecars: [
                {
                    name: 'redis-exporter',
                    image: 'oliver006/redis_exporter:v1.62.0',
                },
            ],
            configFiles: [
                {
                    name: 'redis.conf',
                    target: '/etc/redis/redis.conf',
                    content: 'maxmemory 256mb\n',
                },
            ],
        })
        expect(input).toMatchObject({
            providerId: 'container-registry',
            builderId: 'compose',
            sidecars: [{ name: 'redis-exporter' }],
            configFiles: [{ target: '/etc/redis/redis.conf' }],
        })
        expect(configString(input.providerConfig, 'image')).toBe(
            'redis:7-alpine'
        )
        expect(input.builderConfig).toMatchObject({
            strategy: 'rolling',
            networkMode: 'bridge',
            declaredServices: [
                { name: 'primary', image: 'redis:7-alpine', ports: [] },
                {
                    name: 'redis-exporter',
                    image: 'oliver006/redis_exporter:v1.62.0',
                    ports: [],
                },
            ],
        })
    })

    it('stores the static hosting options on the static builder config', () => {
        const input = buildServiceCreate('p1', {
            name: 'site',
            source: 'git',
            repositoryUrl: 'https://example.com/site.git',
            builder: 'static',
            buildCommand: 'npm run build',
            outputDir: 'dist',
            indexFile: 'app.html',
            errorPage: '404.html',
            buildImage: 'node:20-alpine',
            spaFallback: false,
            trailingSlash: 'always',
            cleanUrls: true,
            cacheControl: {
                default: 'public, max-age=0, must-revalidate',
                assets: 'public, max-age=3600',
            },
        })
        expect(input.builderId).toBe('static')
        expect(input.builderConfig).toMatchObject({
            strategy: 'recreate',
            buildCommand: 'npm run build',
            outputDir: 'dist',
            indexFile: 'app.html',
            errorPage: '404.html',
            buildImage: 'node:20-alpine',
            spaFallback: false,
            trailingSlash: 'always',
            cleanUrls: true,
            cacheControl: {
                default: 'public, max-age=0, must-revalidate',
                assets: 'public, max-age=3600',
            },
        })
    })

    it('keeps the manual runner when no pod is declared', () => {
        const input = buildServiceCreate('p1', {
            name: 'api',
            source: 'image',
            image: 'org/api:1',
        })
        expect(input.builderId).toBe('manual')
    })

    it('knows when the chosen source is missing its field', () => {
        expect(hasServiceSource({ name: 'x', source: 'git' })).toBe(false)
        expect(
            hasServiceSource({ name: 'x', source: 'image', image: 'a' })
        ).toBe(true)
    })
})
