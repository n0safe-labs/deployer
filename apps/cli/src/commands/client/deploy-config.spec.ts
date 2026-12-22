import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { ConfigPlan } from '@deployer/deployer-config'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../client/credential-store'
import { CliError } from '../../runtime/output-errors/errors'

import { DeployConfigCommandService } from './deploy-config/deploy-config.service'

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

const manifest = `
apiVersion: deployer/v1
kind: DeployerConfig
metadata:
  name: web
projects:
  - name: Web
    groups:
      - name: app
        services:
          - name: web
            source:
              type: image
              image: ghcr.io/acme/web:1
            replicas: 2
            autoSleep:
              enabled: false
            environmentVariables:
              - key: API_TOKEN
                value: super-secret
                secret: true
`

type FakeBff = {
    calls: string[]
    client: unknown
}

function fakeBff(): FakeBff {
    const calls: string[] = []
    const client = {
        projects: {
            list: () => {
                calls.push('projects.list')
                return Effect.succeed({ items: [], total: 0 })
            },
            get: () => {
                calls.push('projects.get')
                return Effect.succeed({
                    project: {
                        id: 'p',
                        name: 'Web',
                        description: null,
                        baseDomain: null,
                        archived: false,
                        ownerId: 'u',
                        services: 0,
                        environments: 0,
                        members: 1,
                        latestRelease: null,
                        createdAt: '2026-01-01T00:00:00.000Z',
                        updatedAt: '2026-01-01T00:00:00.000Z',
                    },
                    viewerId: 'u',
                    viewerIsOwner: true,
                    services: [],
                    environments: [
                        {
                            id: 'env-1',
                            name: 'production',
                            slug: 'production',
                            kind: 'stable',
                            description: null,
                            active: true,
                            requireApproval: false,
                            status: 'active',
                        },
                    ],
                    domains: [],
                    notChecked: [],
                    generatedAt: '2026-01-01T00:00:00.000Z',
                })
            },
            create: (input: { name: string; parentId?: string | null }) => {
                calls.push(`projects.create ${input.name}`)
                return Effect.succeed({ id: 'project-1', name: input.name })
            },
        },
        groups: {
            tree: () => {
                calls.push('groups.tree')
                return Effect.succeed({
                    groups: [],
                    services: [],
                    settings: [],
                    allows: [],
                    environments: [],
                    serviceEnvironments: [],
                    blueprints: [],
                    ports: [],
                    bindings: [],
                    policies: [],
                })
            },
            sync: () => {
                calls.push('groups.sync')
                return Effect.succeed({
                    groups: [
                        {
                            id: 'root-1',
                            parentId: null,
                            name: 'Company',
                            slug: 'company',
                            path: 'company',
                            description: null,
                            projectId: null,
                            reserved: false,
                            depth: 1,
                            services: 0,
                            groups: 1,
                        },
                        {
                            id: 'project-group',
                            parentId: 'root-1',
                            name: 'Web',
                            slug: 'web',
                            path: 'company/web',
                            description: null,
                            projectId: 'project-1',
                            reserved: false,
                            depth: 2,
                            services: 0,
                            groups: 1,
                        },
                    ],
                    services: [],
                    settings: [],
                    allows: [],
                    environments: [],
                    serviceEnvironments: [],
                    blueprints: [],
                    ports: [],
                    bindings: [],
                    policies: [],
                })
            },
            create: (input: { name: string; parentId?: string | null }) => {
                calls.push(`groups.create ${input.name}`)
                return Effect.succeed({
                    id: 'group-app',
                    parentId: input.parentId,
                    name: input.name,
                    slug: input.name,
                    path: `company/web/${input.name}`,
                    description: null,
                    projectId: null,
                    reserved: false,
                    depth: 3,
                    services: 0,
                    groups: 0,
                })
            },
            update: () => {
                calls.push('groups.update')
                return Effect.succeed({ ok: true })
            },
            moveService: (input: { serviceId: string }) => {
                calls.push(`groups.moveService ${input.serviceId}`)
                return Effect.succeed({ ok: true })
            },
        },
        services: {
            get: () => {
                throw new Error('no existing service in this test')
            },
            variables: () => {
                calls.push('services.variables')
                return Effect.succeed({
                    project: { id: 'p', name: 'Web' },
                    environment: {
                        id: 'env-1',
                        name: 'production',
                        slug: 'production',
                        kind: 'stable',
                        description: null,
                        active: true,
                        requireApproval: false,
                        status: 'active',
                    },
                    variables: [],
                    generatedAt: '2026-01-01T00:00:00.000Z',
                })
            },
            create: (input: { name: string; parentId?: string | null }) => {
                calls.push(`services.create ${input.name}`)
                return Effect.succeed({ id: 'service-1', name: input.name })
            },
            update: () => {
                calls.push('services.update')
                return Effect.succeed({ ok: true, message: null })
            },
            createVariable: (input: { body: { key: string } }) => {
                calls.push(`services.createVariable ${input.body.key}`)
                return Effect.succeed({ ok: true, message: null })
            },
            updateVariable: () => {
                calls.push('services.updateVariable')
                return Effect.succeed({ ok: true, message: null })
            },
        },
        serviceRuntime: {
            save: () => {
                calls.push('serviceRuntime.save')
                return Effect.succeed({ ok: true, message: null })
            },
        },
    }
    return { calls, client }
}

async function withManifest(
    runTest: (file: string) => Promise<void>
): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), 'deployer-config-'))
    try {
        const file = join(directory, 'deployer.yaml')
        await writeFile(file, manifest, 'utf8')
        await runTest(file)
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
}

describe('deployer plan/apply commands', () => {
    it('plans without writing and never prints a secret value', async () => {
        await withManifest(async (file) => {
            const fake = fakeBff()
            const service = new DeployConfigCommandService.live()
            const result = await run(
                service.plan({ file, environment: 'production' }),
                fake.client
            )

            expect(fake.calls).toEqual(['projects.list', 'groups.tree'])
            expect(result.data.summary.create).toBe(4)
            expect(result.human).not.toContain('super-secret')
            expect(fake.calls.some((call) => call.includes('create'))).toBe(
                false
            )
        })
    })

    it('applies in dependency order with --yes and skips delete candidates', async () => {
        await withManifest(async (file) => {
            const fake = fakeBff()
            const service = new DeployConfigCommandService.live()
            const result = await run(
                service.apply({
                    file,
                    environment: 'production',
                    yes: true,
                    confirm: () => Promise.resolve(true),
                }),
                fake.client
            )

            expect(fake.calls).toEqual([
                'projects.list',
                'groups.tree',
                'projects.create Web',
                'groups.sync',
                'groups.create app',
                'services.create web',
                'services.update',
                'serviceRuntime.save',
                'projects.get',
                'services.variables',
                'services.createVariable API_TOKEN',
            ])
            expect(result.data.applied[0]?.entity).toBe('project')
            expect(fake.calls.some((call) => call.startsWith('delete'))).toBe(
                false
            )
        })
    })

    it('refuses to apply when confirmation is declined', async () => {
        await withManifest(async (file) => {
            const fake = fakeBff()
            const service = new DeployConfigCommandService.live()
            await expect(
                run(
                    service.apply({
                        file,
                        environment: 'production',
                        yes: false,
                        confirm: (_plan: ConfigPlan) => Promise.resolve(false),
                    }),
                    fake.client
                )
            ).rejects.toBeInstanceOf(CliError)
            expect(fake.calls.some((call) => call.includes('create'))).toBe(
                false
            )
        })
    })
})
