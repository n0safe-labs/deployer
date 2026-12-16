import { describe, expect, it } from 'vitest'

import type { GitProviderConnection } from '@deployer/bff-contracts/modules/previews'

import {
    apiSourceOf,
    buildProblems,
    connectionsFor,
    defaultBuild,
    emptySource,
    imageRefOf,
    needsBuild,
    pipeline,
    providerFromHost,
    repositoryLocationFor,
    sourceConnectionFromGit,
    sourceFromImage,
    sourceProblems,
    splitImage,
    type SourceConnection,
} from './model'

const ACCOUNTS: SourceConnection[] = [
    {
        id: 'gh',
        kind: 'github',
        name: 'acme',
        detail: 'GitHub app',
        active: true,
    },
    {
        id: 'bb',
        kind: 'bitbucket',
        name: 'Acme Bitbucket',
        detail: 'acme',
        active: true,
        legacyAppId: 'legacy-bb',
    },
    {
        id: 'gt',
        kind: 'gitea',
        name: 'Acme Gitea',
        detail: 'gitea.example.com',
        active: true,
        legacyAppId: 'legacy-gt',
        baseUrl: 'https://gitea.example.com',
    },
    {
        id: 'dh',
        kind: 'registry',
        name: 'Docker Hub',
        detail: 'registry-1.docker.io',
        registryType: 'dockerhub',
        active: true,
    },
    {
        id: 'ecr',
        kind: 'registry',
        name: 'Prod ECR',
        detail: '123.dkr.ecr.eu-west-1.amazonaws.com',
        registryType: 'custom',
        active: true,
    },
    {
        id: 'own',
        kind: 'registry',
        name: 'Ours',
        detail: 'registry.example.com',
        registryType: 'custom',
        active: true,
    },
]

describe('image references', () => {
    it('splits host, name and tag, and treats a bare name as Docker Hub latest', () => {
        expect(splitImage('ghcr.io/acme/api:2.1')).toEqual({
            host: 'ghcr.io',
            location: 'acme/api',
            refType: 'version',
            ref: '2.1',
        })
        expect(splitImage('postgres')).toEqual({
            host: '',
            location: 'postgres',
            refType: 'version',
            ref: 'latest',
        })
        expect(splitImage('docker.io/library/redis:7')).toMatchObject({
            host: '',
            location: 'library/redis',
            ref: '7',
        })
    })

    it('does not mistake a registry port for a tag', () => {
        expect(splitImage('localhost:5000/api')).toEqual({
            host: 'localhost:5000',
            location: 'api',
            refType: 'version',
            ref: 'latest',
        })
    })

    it('keeps a digest as a digest', () => {
        const digest = `sha256:${'a'.repeat(64)}`
        expect(splitImage(`quay.io/acme/api@${digest}`)).toEqual({
            host: 'quay.io',
            location: 'acme/api',
            refType: 'digest',
            ref: digest,
        })
    })

    it('finds the provider from the host', () => {
        expect(providerFromHost('')).toBe('docker-hub')
        expect(providerFromHost('ghcr.io')).toBe('ghcr')
        expect(providerFromHost('123.dkr.ecr.eu-west-1.amazonaws.com')).toBe(
            'ecr'
        )
        expect(providerFromHost('europe-docker.pkg.dev')).toBe('gar')
        expect(providerFromHost('acme.azurecr.io')).toBe('acr')
        expect(providerFromHost('registry.example.com')).toBe('registry-url')
    })

    it('round-trips an image through a source', () => {
        for (const reference of [
            'postgres:16-alpine',
            'ghcr.io/acme/api:2.1',
            'registry.example.com:5000/team/app:v3',
        ]) {
            expect(imageRefOf(sourceFromImage(reference))).toBe(reference)
        }
    })

    it('has no image for a source that yields code', () => {
        expect(imageRefOf(emptySource('github'))).toBeNull()
    })
})

describe('source and builder are separate', () => {
    it('needs a builder for code and none for an image', () => {
        expect(needsBuild(emptySource('github'))).toBe(true)
        expect(needsBuild(emptySource('upload'))).toBe(true)
        expect(needsBuild(emptySource('template'))).toBe(true)
        expect(needsBuild(emptySource('docker-hub'))).toBe(false)
        expect(needsBuild(emptySource('service'))).toBe(false)
    })

    it('skips the build step in the pipeline for an image, and shows it for code', () => {
        const image = pipeline(
            sourceFromImage('redis:7'),
            defaultBuild(),
            '1 copy'
        )
        expect(image.find((step) => step.id === 'build')?.skipped).toBe(true)
        const code = pipeline(
            { ...emptySource('github'), location: 'acme/api' },
            defaultBuild(),
            '2 copies'
        )
        expect(code.find((step) => step.id === 'build')).toMatchObject({
            skipped: false,
        })
        expect(code.find((step) => step.id === 'source')?.detail).toBe(
            'acme/api @ main on GitHub'
        )
    })

    it('asks for builder fields only for the chosen builder', () => {
        const source = { ...emptySource('github'), location: 'acme/api' }
        expect(
            buildProblems(
                {
                    ...defaultBuild(),
                    builder: 'dockerfile',
                    dockerfilePath: '',
                },
                source
            )
        ).toHaveLength(1)
        expect(
            buildProblems(
                { ...defaultBuild(), builder: 'nixpacks', dockerfilePath: '' },
                source
            )
        ).toHaveLength(0)
        expect(
            buildProblems(
                { ...defaultBuild(true), outputDirectory: '' },
                source
            )
        ).toHaveLength(1)
        expect(
            buildProblems(
                {
                    ...defaultBuild(),
                    builder: 'dockerfile',
                    dockerfilePath: '',
                },
                sourceFromImage('redis:7')
            )
        ).toEqual([])
    })

    it('rejects a bad or repeated build argument', () => {
        const source = { ...emptySource('github'), location: 'acme/api' }
        const args = [{ key: '1BAD', value: '', secret: false }]
        expect(buildProblems({ ...defaultBuild(), args }, source)).toHaveLength(
            1
        )
        const twice = [
            { key: 'A', value: '', secret: false },
            { key: 'A', value: '', secret: true },
        ]
        expect(
            buildProblems({ ...defaultBuild(), args: twice }, source)
        ).toHaveLength(1)
    })
})

describe('checking a source', () => {
    it('wants owner/name on GitHub and a URL on a generic git server', () => {
        const github = { ...emptySource('github'), connectionId: 'gh' }
        expect(
            sourceProblems({ ...github, location: 'api' }, ACCOUNTS)
        ).toHaveLength(1)
        expect(
            sourceProblems({ ...github, location: 'acme/api' }, ACCOUNTS)
        ).toEqual([])
        const url = emptySource('git-url')
        expect(
            sourceProblems({ ...url, location: 'acme/api' }, ACCOUNTS)
        ).toHaveLength(1)
        expect(
            sourceProblems(
                { ...url, location: 'https://git.example.com/acme/api.git' },
                ACCOUNTS
            )
        ).toEqual([])
    })

    it('tells the operator to connect an account when a private provider has none', () => {
        const problems = sourceProblems(
            { ...emptySource('github'), location: 'acme/api' },
            []
        )
        expect(problems.join(' ')).toMatch(/connected GitHub account/)
        expect(
            sourceProblems(
                { ...emptySource('bitbucket'), location: 'acme/api' },
                []
            ).join(' ')
        ).toMatch(/connected Bitbucket account/)
        expect(
            sourceProblems(
                {
                    ...emptySource('gitea'),
                    location: 'https://gitea.example.com/acme/api',
                },
                []
            ).join(' ')
        ).toMatch(/connected Gitea/)
    })

    it('refuses a chosen connection whose last probe did not prove it, naming the provider', () => {
        const problems = sourceProblems(
            {
                ...emptySource('bitbucket'),
                connectionId: 'bb',
                location: 'acme/api',
            },
            [
                ...ACCOUNTS.filter((entry) => entry.id !== 'bb'),
                {
                    id: 'bb',
                    kind: 'bitbucket',
                    name: 'Acme Bitbucket',
                    detail: 'acme',
                    active: false,
                    refusal: 'Bitbucket refused the credential',
                },
            ]
        )
        expect(problems.join(' ')).toContain('Bitbucket refused the credential')
    })

    it('needs no account for a public Docker Hub image', () => {
        expect(
            sourceProblems(
                { ...sourceFromImage('postgres:16'), connectionId: null },
                []
            )
        ).toEqual([])
    })

    it('needs an account for ECR and a registry host for a private registry', () => {
        expect(
            sourceProblems(
                {
                    ...emptySource('ecr'),
                    location: 'api',
                    host: '1.dkr.ecr.eu-west-1.amazonaws.com',
                },
                ACCOUNTS
            ).join(' ')
        ).toMatch(/account/)
        expect(
            sourceProblems(
                {
                    ...emptySource('registry-url'),
                    location: 'api',
                    connectionId: 'own',
                },
                ACCOUNTS
            ).join(' ')
        ).toMatch(/registry host/)
    })

    it('pins a commit to hexadecimal and a digest to sha256', () => {
        const base = {
            ...emptySource('github'),
            connectionId: 'gh',
            location: 'acme/api',
        }
        expect(
            sourceProblems(
                { ...base, refType: 'commit', ref: 'main' },
                ACCOUNTS
            )
        ).toHaveLength(1)
        expect(
            sourceProblems(
                { ...base, refType: 'commit', ref: 'abc1234' },
                ACCOUNTS
            )
        ).toEqual([])
        expect(
            sourceProblems(
                {
                    ...sourceFromImage('acme/api'),
                    refType: 'digest',
                    ref: 'nope',
                },
                ACCOUNTS
            )
        ).toHaveLength(1)
    })

    it('rejects an archive address that is not an archive', () => {
        expect(
            sourceProblems(
                {
                    ...emptySource('archive-url'),
                    location: 'https://x.test/page',
                },
                []
            )
        ).toHaveLength(1)
        expect(
            sourceProblems(
                {
                    ...emptySource('archive-url'),
                    location: 'https://x.test/app.tar.gz',
                },
                []
            )
        ).toEqual([])
    })
})

const gitConnection = (
    provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea',
    overrides: Partial<GitProviderConnection> = {}
): GitProviderConnection => ({
    id: `${provider}-conn`,
    name: `${provider} account`,
    provider,
    baseUrl:
        provider === 'bitbucket'
            ? 'https://api.bitbucket.org/2.0'
            : provider === 'gitea'
              ? 'https://gitea.example.com'
              : provider === 'gitlab'
                ? 'https://gitlab.com'
                : 'https://api.github.com',
    authKind: 'token',
    accountLogin: 'acme',
    username: null,
    appId: null,
    clientId: null,
    installationId: null,
    legacyAppId: `legacy-${provider}`,
    capabilities: {
        repositoryRead: true,
        branchRead: true,
        webhookRegistration: true,
        statusWrite: true,
        checkRuns: false,
    },
    status: 'connected',
    statusDetail: null,
    lastProbedAt: null,
    webhookConfigured: false,
    webhookUrl: null,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
})

describe('unified git connection mapping', () => {
    it('maps all four providers with their legacy mirror id and refusal state', () => {
        for (const provider of [
            'github',
            'gitlab',
            'bitbucket',
            'gitea',
        ] as const) {
            const mapped = sourceConnectionFromGit(gitConnection(provider))
            expect(mapped).toMatchObject({
                id: `${provider}-conn`,
                kind: provider,
                name: `${provider} account`,
                detail: 'acme',
                active: true,
                legacyAppId: `legacy-${provider}`,
                refusal: null,
            })
        }
        expect(
            sourceConnectionFromGit(
                gitConnection('gitea', {
                    status: 'not_configured',
                    accountLogin: null,
                    username: null,
                })
            )
        ).toMatchObject({
            active: false,
            refusal: 'Gitea not connected',
        })
        expect(
            sourceConnectionFromGit(
                gitConnection('bitbucket', { status: 'unauthorized' })
            )
        ).toMatchObject({
            active: false,
            refusal: 'Bitbucket refused the credential',
        })
        expect(
            sourceConnectionFromGit(gitConnection('gitea', { isActive: false }))
        ).toMatchObject({
            active: false,
            refusal: 'Gitea connection is switched off',
        })
    })

    it('builds a Gitea repository URL from the connection base URL', () => {
        expect(
            repositoryLocationFor('gitea', 'acme/api', {
                baseUrl: 'https://gitea.example.com',
            })
        ).toBe('https://gitea.example.com/acme/api')
        expect(
            repositoryLocationFor(
                'bitbucket',
                'acme/api',
                ACCOUNTS.find((entry) => entry.id === 'bb')
            )
        ).toBe('acme/api')
    })
})

describe('connected accounts', () => {
    it('offers each provider only its own accounts', () => {
        expect(
            connectionsFor('github', ACCOUNTS).map((entry) => entry.id)
        ).toEqual(['gh'])
        expect(
            connectionsFor('bitbucket', ACCOUNTS).map((entry) => entry.id)
        ).toEqual(['bb'])
        expect(
            connectionsFor('gitea', ACCOUNTS).map((entry) => entry.id)
        ).toEqual(['gt'])
        expect(
            connectionsFor('docker-hub', ACCOUNTS).map((entry) => entry.id)
        ).toEqual(['dh'])
        expect(connectionsFor('upload', ACCOUNTS)).toEqual([])
    })

    it('tells apart the custom registries by host', () => {
        expect(
            connectionsFor('ecr', ACCOUNTS).map((entry) => entry.id)
        ).toEqual(['ecr'])
        expect(
            connectionsFor('registry-url', ACCOUNTS).map((entry) => entry.id)
        ).toEqual(['own'])
        expect(connectionsFor('gar', ACCOUNTS)).toEqual([])
    })
})

describe('what the project API can hold', () => {
    it('maps git hosts to a repository URL and registries to an image', () => {
        expect(
            apiSourceOf(
                { ...emptySource('github'), location: 'acme/api', ref: 'dev' },
                'api'
            )
        ).toEqual({
            source: 'git',
            repositoryUrl: 'https://github.com/acme/api',
            branch: 'dev',
            provider: 'github',
            native: true,
        })
        expect(
            apiSourceOf(
                {
                    ...emptySource('bitbucket'),
                    connectionId: 'bb',
                    location: 'acme/api',
                },
                'api'
            )
        ).toMatchObject({
            source: 'git',
            repositoryUrl: 'https://bitbucket.org/acme/api',
            provider: 'bitbucket',
            native: true,
        })
        expect(
            apiSourceOf(
                {
                    ...emptySource('gitea'),
                    connectionId: 'gt',
                    location: 'https://gitea.example.com/acme/api',
                },
                'api'
            )
        ).toMatchObject({
            source: 'git',
            repositoryUrl: 'https://gitea.example.com/acme/api',
            provider: 'gitea',
            native: true,
        })
        expect(
            apiSourceOf(sourceFromImage('ghcr.io/acme/api:2'), 'api')
        ).toEqual({
            source: 'image',
            image: 'ghcr.io/acme/api:2',
            native: true,
        })
    })

    it('uses a placeholder for a source nobody has filled in yet', () => {
        expect(apiSourceOf(emptySource('github'), 'api')).toEqual({
            source: 'image',
            image: 'api:pending',
            native: false,
        })
        expect(apiSourceOf(emptySource('docker-hub'), 'api')).toMatchObject({
            native: false,
        })
    })

    it('marks an archive, template or service source as not native', () => {
        expect(
            apiSourceOf(
                { ...emptySource('upload'), location: 'app.zip' },
                'api'
            )
        ).toMatchObject({ native: false })
    })
})
