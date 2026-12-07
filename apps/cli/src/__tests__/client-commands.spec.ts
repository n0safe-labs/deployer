import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { ProjectVariablesView, ReleaseList } from '@deployer/bff-contracts'

import {
    BffClient,
    type BffEffectClient,
    type BffClientShape,
} from '../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../client/credential-store'
import { parseConfigValue } from '../commands/client/config.service'
import {
    ContainersCommandService,
    quoteShellArg,
} from '../commands/client/containers.service'
import { DeploymentsCommandService } from '../commands/client/deployments.service'
import { EnvCommandService } from '../commands/client/env.service'
import { parseSince } from '../commands/client/events.service'
import { MeshCommandService } from '../commands/client/mesh.service'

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
    client: unknown,
    store: CredentialStoreShape = emptyStore
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, store)
        )
    )
}

const page = {
    items: [],
    total: 0,
    service: null,
    notChecked: [],
    generatedAt: '2026-12-04T00:00:00.000Z',
} satisfies ReleaseList

describe('client command services', () => {
    it('maps `deployments list --state running` to the three in-flight statuses', async () => {
        const calls: unknown[] = []
        const client = {
            releases: {
                list: (input: unknown) => {
                    calls.push(input)
                    return Effect.succeed(page)
                },
            },
        }
        const service = new DeploymentsCommandService.live()

        const result = await run(
            service.list({ state: 'running', limit: 20, offset: 0 }),
            client
        )

        expect(result.data).toBe(page)
        expect(calls).toEqual([
            {
                query: {
                    limit: 20,
                    offset: 0,
                    statuses: ['queued', 'building', 'deploying'],
                },
            },
        ])
    })

    it('updates an existing env key and creates a new one without declassifying secrets', async () => {
        const view = {
            project: { id: 'project', name: 'Storefront' },
            environment: {
                id: 'environment',
                projectId: 'project',
                name: 'production',
                slug: 'production',
                kind: 'stable',
                description: null,
                active: true,
                requireApproval: false,
                createdAt: '2026-12-04T00:00:00.000Z',
            },
            variables: [
                {
                    id: 'variable-existing',
                    serviceId: null,
                    key: 'EXISTING',
                    isSecret: true,
                    value: null,
                    masked: '••••••••',
                    hasValue: true,
                    description: null,
                    previewOnly: false,
                },
            ],
            generatedAt: '2026-12-04T00:00:00.000Z',
        } as unknown as ProjectVariablesView
        const created: unknown[] = []
        const updated: unknown[] = []
        const client = {
            services: {
                variables: () => Effect.succeed(view),
                createVariable: (input: unknown) => {
                    created.push(input)
                    return Effect.succeed({ ok: true, message: null })
                },
                updateVariable: (input: unknown) => {
                    updated.push(input)
                    return Effect.succeed({ ok: true, message: null })
                },
            },
        }
        const service = new EnvCommandService.live()

        const result = await run(
            service.set(
                'service',
                'environment',
                ['NEW=value', 'EXISTING=new'],
                ['NEW']
            ),
            client
        )

        expect(result.data).toEqual({
            created: ['NEW'],
            updated: ['EXISTING'],
        })
        expect(created).toEqual([
            {
                params: { serviceId: 'service', environmentId: 'environment' },
                body: { key: 'NEW', value: 'value', isSecret: true },
            },
        ])
        expect(updated).toEqual([
            {
                params: {
                    serviceId: 'service',
                    environmentId: 'environment',
                    variableId: 'variable-existing',
                },
                body: { value: 'new', isSecret: true },
            },
        ])
    })

    it('runs a container command through the typed terminal session', async () => {
        const inputs: unknown[] = []
        let closed = false
        const client = {
            containers: {
                terminalOpen: () =>
                    Effect.succeed({
                        sessionId: 'session',
                        containerId: 'container',
                        shell: 'sh',
                        user: 'root',
                        workingDir: '/',
                        openedAt: '2026-12-04T00:00:00.000Z',
                    }),
                terminalStream: () =>
                    Effect.succeed(
                        (async function* () {
                            await Promise.resolve()
                            yield {
                                sessionId: 'session',
                                at: '2026-12-04T00:00:00.000Z',
                                type: 'output',
                                data: 'hello\n',
                            }
                            yield {
                                sessionId: 'session',
                                at: '2026-12-04T00:00:00.000Z',
                                type: 'status',
                                data: 'Shell exited',
                            }
                        })()
                    ),
                terminalInput: (input: unknown) => {
                    inputs.push(input)
                    return Effect.succeed({ ok: true })
                },
                terminalClose: () => {
                    closed = true
                    return Effect.succeed({ ok: true })
                },
            },
        }
        const service = new ContainersCommandService.live()

        const result = await run(
            service.exec({
                containerId: 'container',
                command: ['echo', 'hello'],
            }),
            client
        )

        expect(result.data.output).toBe('hello\n')
        expect(inputs).toEqual([
            { sessionId: 'session', input: "'echo' 'hello'\nexit\n" },
        ])
        expect(closed).toBe(true)
    })

    it('writes the mesh profile without the invite token', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'deployer-cli-mesh-'))
        try {
            const admission = {
                kind: 'operator' as const,
                scope: ['mesh'],
                expiresAt: Date.now() + 60 * 60 * 1000,
                issuer: 'node-a',
            }
            const client = {
                mesh: {
                    describe: () =>
                        Effect.succeed({
                            admission,
                            address: 'ws://node-a:8080',
                        }),
                },
            }
            const service = new MeshCommandService.live()

            const result = await run(
                service.connect({ token: 'guest-token' }),
                client,
                {
                    path: join(directory, 'credentials.json'),
                } as CredentialStoreShape
            )

            const raw = await readFile(result.data.profilePath, 'utf8')
            const profile = JSON.parse(raw) as {
                token?: string
                address: string
                admission: { kind: string }
            }
            expect(profile.token).toBeUndefined()
            expect(profile.address).toBe('ws://node-a:8080')
            expect(profile.admission.kind).toBe('operator')
            expect((await stat(result.data.profilePath)).mode & 0o777).toBe(
                0o600
            )
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })
})

describe('client command helpers', () => {
    it('parses JSON config values and falls back to the typed string', () => {
        expect(parseConfigValue('true')).toBe(true)
        expect(parseConfigValue('{"a":1}')).toEqual({ a: 1 })
        expect(parseConfigValue('hello')).toBe('hello')
    })

    it('quotes one argv element as POSIX shell data', () => {
        expect(quoteShellArg("it's")).toBe(`'it'"'"'s'`)
        expect(quoteShellArg('a b')).toBe(`'a b'`)
    })

    it('parses durations as a floor before now', () => {
        const before = Date.now()
        const parsed = parseSince('15m')
        expect(parsed).toBeDefined()
        expect(parsed).toBeLessThanOrEqual(before - 14 * 60_000)
        expect(parsed).toBeGreaterThanOrEqual(before - 16 * 60_000)
        expect(parseSince('not-a-duration')).toBeUndefined()
    })
})
