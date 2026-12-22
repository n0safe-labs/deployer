import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../client/credential-store'
import { CliError, CommandUsageError } from '../../runtime/output-errors/errors'

import {
    DeclarativeHistoryCommand,
    DeclarativePlanCommand,
} from './declarative/declarative.command'
import {
    DeclarativeCommandService,
    type DeclarativeCommandServiceShape,
    type DeclarativeHistoryOptions,
} from './declarative/declarative.service'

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

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SENTINEL = 'super-secret-sentinel'

const manifest = `
apiVersion: deployer/v1
kind: Project
project:
  name: Web
services:
  - name: web
    env:
      API_TOKEN: "secret://api-token"
      PLAIN: "${SENTINEL}"
`

const planFixture = {
    projectId: PROJECT_ID,
    manifestHash: 'manifest-hash',
    planHash: 'plan-hash-1',
    noop: false,
    summary: {
        create: 1,
        update: 1,
        unchanged: 0,
        remove: 1,
        manual: 0,
        errors: 0,
    },
    changes: [
        {
            entity: 'service',
            name: 'web',
            action: 'update',
            fields: [
                { field: 'image', from: 'ghcr.io/acme/web:1', to: SENTINEL },
            ],
        },
    ],
    issues: [],
    resolvedConfig: { project: { TOKEN: SENTINEL }, services: {} },
    dynamicEnvironment: [],
    preview: null,
    diagnostics: [],
    secretReferences: [
        {
            name: 'api-token',
            ref: 'secret://api-token',
            hash: 'abc123hash',
            present: true,
            usedBy: ['web'],
        },
    ],
    plannedAt: '2026-01-01T00:00:00.000Z',
}

const applyFixture = {
    projectId: PROJECT_ID,
    manifestHash: 'manifest-hash',
    planHash: 'plan-hash-1',
    appliedAt: '2026-01-01T01:00:00.000Z',
    applied: [{ entity: 'service', name: 'web', action: 'update' }],
    skipped: [{ name: 'old', reason: 'removal never deletes' }],
    issues: [],
    diagnostics: [],
}

const driftFixture = {
    projectId: PROJECT_ID,
    managed: true,
    appliedAt: '2026-01-01T01:00:00.000Z',
    manifestHash: 'manifest-hash',
    drifted: true,
    changes: [
        {
            entity: 'service',
            name: 'web',
            action: 'update',
            fields: ['image'],
        },
    ],
    diagnostics: [],
    secretDrift: [
        {
            name: 'api-token',
            ref: 'secret://api-token',
            changed: true,
            hash: 'def456hash',
        },
    ],
}

const historyFixture = {
    items: [
        {
            id: '22222222-2222-4222-8222-222222222222',
            projectId: PROJECT_ID,
            operation: 'apply',
            status: 'applied',
            actorId: 'user-1',
            actorName: 'Ada',
            manifestHash: 'manifest-hash',
            planHash: 'plan-hash-1234567890abcdef',
            expectedPlanHash: null,
            summary: {
                create: 1,
                update: 1,
                unchanged: 0,
                remove: 0,
                manual: 0,
                errors: 0,
            },
            changes: [],
            diagnostics: [],
            secretReferences: [
                {
                    name: 'api-token',
                    ref: 'secret://api-token',
                    hash: 'abc123hash',
                    present: true,
                },
            ],
            createdAt: '2026-01-01T01:00:00.000Z',
        },
    ],
    total: 1,
}

type PlanCallInput = {
    params: { projectId: string }
    body: { document: unknown; environment?: string }
}

type ApplyCallInput = {
    params: { projectId: string }
    body: { document: unknown; expectedPlanHash: string; environment?: string }
}

type HistoryCallInput = {
    params: { projectId: string }
    query: { limit: number; offset: number; operation?: string }
}

type FakeBff = {
    calls: string[]
    client: unknown
    planInputs: PlanCallInput[]
    applyInputs: ApplyCallInput[]
    historyInputs: HistoryCallInput[]
}

function fakeBff(
    options: {
        stale?: boolean
        projects?: { id: string; name: string }[]
    } = {}
): FakeBff {
    const calls: string[] = []
    const planInputs: PlanCallInput[] = []
    const applyInputs: ApplyCallInput[] = []
    const historyInputs: HistoryCallInput[] = []
    const projects = options.projects ?? [{ id: PROJECT_ID, name: 'Web' }]
    const client = {
        projects: {
            list: (input: { query: { limit: number; offset: number } }) => {
                calls.push(
                    `projects.list limit=${String(input.query.limit)} offset=${String(input.query.offset)}`
                )
                return Effect.succeed({
                    items: projects.slice(
                        input.query.offset,
                        input.query.offset + input.query.limit
                    ),
                    total: projects.length,
                })
            },
        },
        declarative: {
            plan: (input: PlanCallInput) => {
                calls.push('declarative.plan')
                planInputs.push(input)
                return Effect.succeed(planFixture)
            },
            apply: (input: ApplyCallInput) => {
                calls.push('declarative.apply')
                applyInputs.push(input)
                if (options.stale === true) {
                    return Effect.fail({
                        code: 'CONFLICT',
                        status: 409,
                        message:
                            'The plan changed since it was approved; re-run plan and approve the new diff.',
                    })
                }
                return Effect.succeed(applyFixture)
            },
            drift: (input: { params: { projectId: string } }) => {
                calls.push('declarative.drift')
                expect(input.params.projectId).toBe(PROJECT_ID)
                return Effect.succeed(driftFixture)
            },
            history: (input: HistoryCallInput) => {
                calls.push('declarative.history')
                historyInputs.push(input)
                return Effect.succeed(historyFixture)
            },
        },
    }
    return { calls, client, planInputs, applyInputs, historyInputs }
}

async function withFile(
    contents: string,
    runTest: (file: string) => Promise<void>
): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), 'deployer-declarative-'))
    try {
        const file = join(directory, 'deployer.yaml')
        await writeFile(file, contents, 'utf8')
        await runTest(file)
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
}

describe('declarative service', () => {
    it('plans by project name, passing the parsed document, and renders refs and hashes only', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            const result = await run(
                service.plan({
                    file,
                    project: 'Web',
                    environment: 'staging',
                }),
                fake.client
            )

            expect(fake.calls).toEqual([
                'projects.list limit=100 offset=0',
                'declarative.plan',
            ])
            const input = fake.planInputs[0]
            expect(input?.params.projectId).toBe(PROJECT_ID)
            expect(input?.body.environment).toBe('staging')
            const document = input?.body.document as {
                services: { env: Record<string, string> }[]
            }
            expect(document.services[0]?.env.API_TOKEN).toBe(
                'secret://api-token'
            )
            expect(result.data.planHash).toBe('plan-hash-1')
            expect(result.human).toContain('secret://api-token')
            expect(result.human).toContain('abc123hash')
            expect(result.human).not.toContain(SENTINEL)
        })
    })

    it('uses a UUID project directly without listing projects', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            await run(service.plan({ file, project: PROJECT_ID }), fake.client)
            expect(fake.calls).toEqual(['declarative.plan'])
        })
    })

    it('fails on an invalid file before any network call', async () => {
        await withFile('', async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            const failure = await run(
                service.plan({ file, project: PROJECT_ID }),
                fake.client
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(CliError)
            expect((failure as CliError).code).toBe('DECLARATIVE_INVALID')
            expect((failure as CliError).exitCode).toBe(2)
            expect(fake.calls).toEqual([])
        })
    })

    it('fails with PROJECT_NOT_FOUND for an unknown project name', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            const failure = await run(
                service.plan({ file, project: 'Nope' }),
                fake.client
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(CliError)
            expect((failure as CliError).code).toBe('PROJECT_NOT_FOUND')
            expect(
                fake.calls.some((call) => call.startsWith('declarative'))
            ).toBe(false)
        })
    })

    it('fails with PROJECT_AMBIGUOUS when a name matches several projects', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff({
                projects: [
                    { id: PROJECT_ID, name: 'Web' },
                    {
                        id: '33333333-3333-4333-8333-333333333333',
                        name: 'Web',
                    },
                ],
            })
            const service = new DeclarativeCommandService.live()
            const failure = await run(
                service.plan({ file, project: 'Web' }),
                fake.client
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(CliError)
            expect((failure as CliError).code).toBe('PROJECT_AMBIGUOUS')
            expect(
                fake.calls.some((call) => call.startsWith('declarative'))
            ).toBe(false)
        })
    })

    it('apply with --yes and no hash plans first, then applies the returned hash', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            const result = await run(
                service.apply({
                    file,
                    project: PROJECT_ID,
                    yes: true,
                    confirm: () => Promise.resolve(false),
                }),
                fake.client
            )

            expect(fake.calls).toEqual([
                'declarative.plan',
                'declarative.apply',
            ])
            expect(fake.applyInputs[0]?.body.expectedPlanHash).toBe(
                'plan-hash-1'
            )
            expect(result.data.applied[0]?.name).toBe('web')
            expect(result.human).not.toContain(SENTINEL)
        })
    })

    it('apply without --yes asks for confirmation and writes nothing when declined', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            const failure = await run(
                service.apply({
                    file,
                    project: PROJECT_ID,
                    yes: false,
                    confirm: () => Promise.resolve(false),
                }),
                fake.client
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(CliError)
            expect((failure as CliError).code).toBe('APPLY_CANCELLED')
            expect(fake.calls).toEqual(['declarative.plan'])
        })
    })

    it('apply applies the confirmed plan hash without re-planning', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff()
            const service = new DeclarativeCommandService.live()
            let confirmCalled = false
            const result = await run(
                service.apply({
                    file,
                    project: PROJECT_ID,
                    yes: false,
                    planHash: 'plan-hash-1',
                    confirm: () => {
                        confirmCalled = true
                        return Promise.resolve(false)
                    },
                }),
                fake.client
            )

            expect(confirmCalled).toBe(false)
            expect(fake.calls).toEqual(['declarative.apply'])
            expect(fake.applyInputs[0]?.body.expectedPlanHash).toBe(
                'plan-hash-1'
            )
            expect(result.data.planHash).toBe('plan-hash-1')
        })
    })

    it('surfaces a stale plan hash as a typed PLAN_STALE refusal', async () => {
        await withFile(manifest, async (file) => {
            const fake = fakeBff({ stale: true })
            const service = new DeclarativeCommandService.live()
            const failure = await run(
                service.apply({
                    file,
                    project: PROJECT_ID,
                    yes: true,
                    planHash: 'old-plan-hash',
                    confirm: () => Promise.resolve(true),
                }),
                fake.client
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(CliError)
            expect((failure as CliError).code).toBe('PLAN_STALE')
            expect((failure as CliError).exitCode).toBe(1)
            expect((failure as CliError).hint).toContain('deployer plan')
            expect(JSON.stringify(failure)).not.toContain(SENTINEL)
            expect(fake.calls).toEqual(['declarative.apply'])
        })
    })

    it('drift renders field names and secret refs and hashes only', async () => {
        const fake = fakeBff()
        const service = new DeclarativeCommandService.live()
        const result = await run(service.drift({ project: 'Web' }), fake.client)

        expect(fake.calls).toEqual([
            'projects.list limit=100 offset=0',
            'declarative.drift',
        ])
        expect(result.human).toContain('image')
        expect(result.human).toContain('secret://api-token')
        expect(result.human).toContain('def456hash')
        expect(result.human).not.toContain(SENTINEL)
    })

    it('history passes limit, offset and operation, and renders one line per entry', async () => {
        const fake = fakeBff()
        const service = new DeclarativeCommandService.live()
        const result = await run(
            service.history({
                project: PROJECT_ID,
                limit: 5,
                offset: 10,
                operation: 'apply',
            }),
            fake.client
        )

        expect(fake.historyInputs[0]?.params.projectId).toBe(PROJECT_ID)
        expect(fake.historyInputs[0]?.query).toEqual({
            limit: 5,
            offset: 10,
            operation: 'apply',
        })
        expect(result.human).toContain('Ada')
        expect(result.human).toContain('applied')
        expect(result.human).toContain('2026-01-01T01:00:00.000Z')
    })
})

describe('declarative commands', () => {
    function runCommand<A, E>(
        effect: Effect.Effect<
            A,
            E,
            DeclarativeCommandService | BffClient | CredentialStore
        >,
        service: DeclarativeCommandServiceShape
    ): Promise<A> {
        return Effect.runPromise(
            effect.pipe(
                Effect.provideService(DeclarativeCommandService, service),
                Effect.provideService(BffClient, bffWith({})),
                Effect.provideService(CredentialStore, emptyStore)
            )
        )
    }

    function stubService(
        history: (options: DeclarativeHistoryOptions) => Promise<unknown>
    ): DeclarativeCommandServiceShape {
        return {
            plan: () => Effect.fail(new Error('unused')),
            apply: () => Effect.fail(new Error('unused')),
            drift: () => Effect.fail(new Error('unused')),
            history: (options) =>
                Effect.promise(() =>
                    history(options).then(() => ({
                        data: { items: [], total: 0 },
                        human: 'history',
                    }))
                ),
        }
    }

    it('plan command requires --project', async () => {
        const command = new DeclarativePlanCommand()
        const failure = await runCommand(
            command.execute([], {}),
            stubService(() => Promise.resolve(undefined))
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(CommandUsageError)
    })

    it('history command coerces --limit and passes --operation through', async () => {
        let captured: DeclarativeHistoryOptions | undefined
        const command = new DeclarativeHistoryCommand()
        await runCommand(
            command.execute([], {
                project: 'Web',
                limit: '5',
                operation: 'apply',
            }),
            stubService((options) => {
                captured = options
                return Promise.resolve(undefined)
            })
        )

        expect(captured?.project).toBe('Web')
        expect(captured?.limit).toBe(5)
        expect(captured?.offset).toBe(0)
        expect(captured?.operation).toBe('apply')
    })
})
