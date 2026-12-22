import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'
import { CliError } from '../../../runtime/output-errors/errors'

import { confirmConfigRepoChange } from './config-repo.command'
import { ConfigRepoCommandService } from './config-repo.service'

const emptyStore = {} as CredentialStoreShape

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, BffClient | CredentialStore>,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore)
        )
    )
}

function failure<A, E>(
    effect: Effect.Effect<A, E, BffClient | CredentialStore>,
    client: unknown
): Promise<E> {
    return run(effect, client).then(
        () => Promise.reject(new Error('expected failure')),
        (error: unknown) => error as E
    )
}

const SHA_A = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)

const STATUS = {
    head: {
        sha: SHA_A,
        parents: [],
        authorName: 'Ada',
        authorEmail: 'ada@example.test',
        authoredAt: '2026-12-16T09:00:00.000Z',
        subject: 'config',
        trust: {
            status: 'trusted' as const,
            via: 'author' as const,
            signerFingerprint: null,
        },
    },
    remoteUrl:
        'https://x-access-token:server-secret@github.com/acme/config.git',
    branch: 'main',
    dirty: false,
    policy: {
        trustedSigners: [],
        trustedAuthors: ['ada@example.test'],
        allowUntrusted: false,
    },
    revisionCount: 3,
}

const PREVIEW = {
    files: [{ path: 'projects/acme/project.yaml', content: 'kind: Project' }],
    fileDiff: [
        { path: 'projects/acme/project.yaml', status: 'modified' as const },
    ],
    previewHash: 'preview-hash-exact',
    baseCommit: SHA_A,
    branch: 'config/publish-abcdef',
    mode: 'pull-request' as const,
    dirty: false,
    canPublish: true,
    blockers: [],
}

const PUBLISH_RESULT = {
    mode: 'pull-request' as const,
    commit: SHA_B,
    branch: 'config/publish-abcdef',
    pushed: true,
    pullRequestUrl:
        'https://github.com/acme/config/compare/main...config/publish-abcdef',
    pullRequestCreated: false,
    compareUrl:
        'https://github.com/acme/config/compare/main...config/publish-abcdef',
    previewHash: PREVIEW.previewHash,
    publishedAt: '2026-12-16T10:00:00.000Z',
}

const CONNECTION = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-a',
    name: 'platform',
    provider: 'github' as const,
    remoteUrl: 'https://github.com/acme/config.git',
    branch: 'main',
    hasAccessToken: true,
    isActive: true,
    createdBy: 'admin-1',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
}

const service = new ConfigRepoCommandService.live()

let tempDir: string | null = null

afterEach(async () => {
    if (tempDir !== null) {
        await rm(tempDir, { recursive: true, force: true })
        tempDir = null
    }
    vi.restoreAllMocks()
})

async function tempFile(content: string): Promise<string> {
    tempDir = await mkdtemp(join(tmpdir(), 'config-repo-cli-'))
    const file = join(tempDir, 'project.yaml')
    await writeFile(file, content, 'utf8')
    return file
}

describe('config-repo CLI service', () => {
    it('forwards status and redacts remote credentials in human output', async () => {
        const client = {
            configRepo: {
                status: vi.fn(() => Effect.succeed(STATUS)),
            },
        }
        const result = await run(service.status(), client)
        expect(client.configRepo.status).toHaveBeenCalledWith({})
        expect(result.human).toContain('https://github.com/acme/config.git')
        expect(result.human).not.toContain('server-secret')
        expect(result.human).toContain('Branch: main')
        expect(result.human).toContain('Revisions: 3')
    })

    it('forwards pull as sync and forwards branch when supplied', async () => {
        const sync = vi.fn(() =>
            Effect.succeed({
                updated: true,
                from: SHA_A,
                to: SHA_B,
                remoteUrl:
                    'https://x-access-token:server-secret@github.com/acme/config.git',
            })
        )
        const client = { configRepo: { sync } }
        const result = await run(service.pull({ branch: 'main' }), client)
        expect(sync).toHaveBeenCalledWith({ branch: 'main' })
        expect(result.human).toContain('Updated from remote.')
        expect(result.human).not.toContain('server-secret')
        await run(service.pull({}), client)
        expect(sync).toHaveBeenCalledWith({})
    })

    it('previews, confirms and publishes a file in pull-request mode with honest degraded compare URL', async () => {
        const file = await tempFile('apiVersion: deployer/v1\nkind: Project\n')
        const publishPreview = vi.fn(() => Effect.succeed(PREVIEW))
        const publish = vi.fn(() => Effect.succeed(PUBLISH_RESULT))
        const client = { configRepo: { publishPreview, publish } }
        const confirm = vi.fn((label: string) => {
            expect(label).toContain(PREVIEW.previewHash)
            return Promise.resolve(true)
        })

        const result = await run(
            service.publish({
                file,
                path: 'projects/acme/project.yaml',
                mode: 'pull-request',
                message: 'Update config',
                yes: false,
                confirm,
            }),
            client
        )

        expect(confirm).toHaveBeenCalledOnce()
        expect(publishPreview).toHaveBeenCalledWith({
            files: [
                {
                    path: 'projects/acme/project.yaml',
                    content: 'apiVersion: deployer/v1\nkind: Project\n',
                },
            ],
            mode: 'pull-request',
            message: 'Update config',
        })
        expect(publish).toHaveBeenCalledWith({
            files: [
                {
                    path: 'projects/acme/project.yaml',
                    content: 'apiVersion: deployer/v1\nkind: Project\n',
                },
            ],
            mode: 'pull-request',
            message: 'Update config',
            previewHash: PREVIEW.previewHash,
            baseCommit: SHA_A,
        })
        expect(result.human).toContain(PREVIEW.previewHash)
        expect(result.human).toContain('No provider token was used')
        expect(result.human).toContain(PUBLISH_RESULT.compareUrl)
    })

    it('refuses publish when confirmation is declined and never calls publish', async () => {
        const file = await tempFile('kind: Project\n')
        const publishPreview = vi.fn(() => Effect.succeed(PREVIEW))
        const publish = vi.fn(() => Effect.succeed(PUBLISH_RESULT))
        const client = { configRepo: { publishPreview, publish } }

        const error = await failure(
            service.publish({
                file,
                path: 'projects/acme/project.yaml',
                mode: 'pull-request',
                message: 'Update config',
                yes: false,
                confirm: () => Promise.resolve(false),
            }),
            client
        )
        expect(error).toBeInstanceOf(CliError)
        expect((error as CliError).code).toBe('PUBLISH_CANCELLED')
        expect(publish).not.toHaveBeenCalled()

        await run(
            service.publish({
                file,
                path: 'projects/acme/project.yaml',
                mode: 'pull-request',
                message: 'Update config',
                yes: true,
                confirm: () =>
                    Promise.reject(
                        new Error('confirm must not be called with --yes')
                    ),
            }),
            client
        )
        expect(publish).toHaveBeenCalledOnce()
    })

    it('refuses loudly in a non-TTY session when confirmation is needed', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(
            process.stdin,
            'isTTY'
        )
        Object.defineProperty(process.stdin, 'isTTY', {
            value: false,
            configurable: true,
        })
        try {
            await expect(
                confirmConfigRepoChange('confirm? [y/N]')
            ).rejects.toMatchObject({
                code: 'CONFIRMATION_REQUIRED',
            })
        } finally {
            if (descriptor === undefined) {
                delete (process.stdin as unknown as Record<string, unknown>)
                    .isTTY
            } else {
                Object.defineProperty(process.stdin, 'isTTY', descriptor)
            }
        }
    })

    it('maps a stale publish conflict to typed PLAN_STALE and propagates other errors', async () => {
        const file = await tempFile('kind: Project\n')
        const stale = {
            code: 'CONFLICT',
            status: 409,
            message:
                'The repository moved since the preview; preview the change again.',
        }
        const client = {
            configRepo: {
                publishPreview: vi.fn(() => Effect.succeed(PREVIEW)),
                publish: vi.fn(() => Effect.fail(stale)),
            },
        }

        const error = await failure(
            service.publish({
                file,
                path: 'projects/acme/project.yaml',
                mode: 'pull-request',
                message: 'Update config',
                yes: true,
                confirm: () => Promise.resolve(true),
            }),
            client
        )
        expect(error).toBeInstanceOf(CliError)
        expect((error as CliError).code).toBe('PLAN_STALE')

        const forbidden = {
            code: 'FORBIDDEN',
            status: 403,
            message: 'Only a platform operator may apply',
        }
        const applyClient = {
            configRepo: {
                apply: vi.fn(() => Effect.fail(forbidden)),
            },
        }
        const applyError = await failure(
            service.apply({
                commit: SHA_A,
                planHash: 'plan-1',
                yes: true,
                confirm: () => Promise.resolve(true),
            }),
            applyClient
        )
        expect(applyError).toBe(forbidden)
    })

    it('connects with a write-only token and never prints the token', async () => {
        const connect = vi.fn(() => Effect.succeed({ connection: CONNECTION }))
        const client = { configRepo: { connect } }
        const result = await run(
            service.connect({
                name: 'platform',
                provider: 'github',
                remoteUrl: 'https://github.com/acme/config.git',
                branch: 'main',
                accessToken: 'tok-never-printed',
            }),
            client
        )
        expect(connect).toHaveBeenCalledWith({
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'main',
            accessToken: 'tok-never-printed',
        })
        expect(result.human).not.toContain('tok-never-printed')
        expect(result.human).toContain('token=stored (write-only)')
    })
})
