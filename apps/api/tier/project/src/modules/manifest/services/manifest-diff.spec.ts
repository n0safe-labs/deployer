import { describe, expect, it } from 'vitest'

import {
    deployerManifestSchema,
    releasePolicySchema,
    type DeployerManifest,
} from '@deployer/project-contracts'

import {
    isFileManagedServiceMetadata,
    isFileManagedProjectMetadata,
} from '@/modules/project/domain/managed'

import {
    compilePreviewPolicy,
    diffManifest,
    generateManifest,
    hashManifest,
    mergeConfigLevels,
    resolveManifestConfig,
    serviceManifestMetadata,
    type ManifestLock,
    type ManifestState,
} from './manifest-diff'

const API = {
    name: 'api',
    provider: { id: 'github' as const, config: { sourceUrl: 'x' } },
    builder: { id: 'manual' as const },
    port: 3000,
    env: { LOG_LEVEL: 'info' },
    health: { path: '/health', interval: 30 },
}
const DB = {
    name: 'db',
    provider: { id: 'manual' as const },
    builder: { id: 'manual' as const },
    env: { POSTGRES_USER: 'shop' },
}

const BASE = {
    apiVersion: 'deployer/v1' as const,
    project: { name: 'shop' },
    environments: [{ name: 'production', kind: 'stable' as const }],
    services: [API, DB],
}

function parsed(overrides: Record<string, unknown> = {}): DeployerManifest {
    return deployerManifestSchema.parse({ ...BASE, ...overrides })
}

function lockFor(manifest: DeployerManifest): ManifestLock {
    return {
        managed: true,
        manifestHash: hashManifest(manifest),
        manifest: manifest,
        resolvedConfig: resolveManifestConfig(manifest),
        appliedAt: '2026-11-17T00:00:00.000Z',
        appliedBy: 'user-1',
    }
}

/** The live state an apply of `manifest` would leave behind. */
function convergedState(manifest: DeployerManifest): ManifestState {
    const groupIdByName = new Map(
        manifest.groups.map(
            (group, index) => [group.name, `group-${String(index)}`] as const
        )
    )
    return {
        project: {
            name: manifest.project.name,
            description: manifest.project.description ?? null,
            baseDomain: manifest.project.baseDomain ?? null,
            env: {},
            lock: lockFor(manifest),
        },
        environments: manifest.environments.map((environment, index) => ({
            id: `env-${String(index)}`,
            name: environment.name,
            kind: environment.kind,
            description: environment.description ?? null,
        })),
        groups: manifest.groups.map((group, index) => ({
            id: `group-${String(index)}`,
            name: group.name,
            parent: group.parent ?? null,
            description: group.description ?? null,
        })),
        projectGroupId: 'project-group',
        services: manifest.services.map((service, index) => ({
            id: `service-${String(index)}`,
            name: service.name,
            groupId: service.group
                ? (groupIdByName.get(service.group) ?? null)
                : null,
            type: service.type,
            description: service.description ?? null,
            providerId: service.provider.id,
            providerConfig: { ...(service.provider.config ?? {}) },
            builderId: service.builder.id,
            builderConfig: { ...(service.builder.config ?? {}) },
            port: service.port ?? null,
            environmentVariables: Object.fromEntries(
                Object.entries(service.env ?? {}).filter(
                    (entry): entry is [string, string] =>
                        typeof entry[1] === 'string'
                )
            ),
            resourceLimits: service.resourceLimits ?? null,
            healthCheckPath: service.health?.path ?? null,
            healthCheckInterval: service.health?.interval ?? null,
            healthCheckTimeout: service.health?.timeout ?? null,
            healthCheckRetries: service.health?.retries ?? null,
            customDomains: service.domains,
            preview: service.preview ?? null,
            release: service.release
                ? releasePolicySchema.parse(service.release)
                : null,
            metadata: serviceManifestMetadata(null, hashManifest(manifest)),
            dependsOn: service.dependencies.map((dependency, edge) => ({
                id: `edge-${String(index)}-${String(edge)}`,
                name: dependency.service,
                targetConfig: {
                    mode: dependency.mode,
                    environment: dependency.environment ?? null,
                    link: dependency.link,
                    seed: dependency.seed,
                    lifecycle: dependency.lifecycle,
                },
            })),
        })),
        projectDomains: [],
    }
}

const context = (manifest: DeployerManifest) => ({
    projectId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    lock: lockFor(manifest),
})

describe('deployer.yaml schema', () => {
    it('fills the defaults a repo file may omit', () => {
        const manifest = parsed()
        expect(manifest.kind).toBe('Project')
        expect(manifest.config.managedBy).toBe('file')
        expect(manifest.services[0]?.type).toBe('application')
        expect(manifest.services[0]?.domains).toEqual([])
        expect(manifest.services[0]?.dependsOn).toEqual([])
    })

    it('rejects an unknown apiVersion', () => {
        expect(() =>
            deployerManifestSchema.parse({ ...BASE, apiVersion: 'v2' })
        ).toThrow()
    })

    it('rejects duplicate services and unknown dependency targets', () => {
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                services: [API, API],
            })
        ).toThrow()
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                services: [
                    {
                        ...API,
                        dependsOn: ['ghost'],
                    },
                ],
            })
        ).toThrow()
    })

    it('requires link values to be references, never plaintext', () => {
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                services: [
                    {
                        ...API,
                        dependencies: [
                            {
                                service: 'db',
                                mode: 'shared',
                                link: { URL: 'x' },
                            },
                        ],
                    },
                    DB,
                ],
            })
        ).toThrow()
    })

    it('accepts a group tree and rejects an unknown parent, a cycle and an unknown service group', () => {
        const withGroups = parsed({
            groups: [
                { name: 'platform', description: 'Shared' },
                { name: 'platform/api', parent: 'platform' },
            ],
            services: [{ ...API, group: 'platform/api' }, DB],
        })
        expect(withGroups.groups.map((group) => group.name)).toEqual([
            'platform',
            'platform/api',
        ])
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                groups: [{ name: 'a', parent: 'ghost' }],
            })
        ).toThrow(/unknown parent/)
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                groups: [
                    { name: 'a', parent: 'b' },
                    { name: 'b', parent: 'a' },
                ],
            })
        ).toThrow(/ancestor/)
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                groups: [{ name: 'a' }, { name: 'a' }],
            })
        ).toThrow(/Duplicate group/)
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                services: [{ ...API, group: 'ghost' }, DB],
            })
        ).toThrow(/unknown group/)
    })

    it('requires an external dependency to keep its target', () => {
        expect(() =>
            deployerManifestSchema.parse({
                ...BASE,
                services: [
                    API,
                    {
                        ...DB,
                        dependencies: [
                            {
                                service: 'outside',
                                mode: 'external',
                                environment: 'https://db.example',
                            },
                        ],
                    },
                ],
            })
        ).toThrow(/lifecycle/)
    })
})

describe('config levels', () => {
    it('merges organization → project → service, null unsets', () => {
        expect(
            mergeConfigLevels([
                { region: 'eu', log: 'warn' },
                { log: 'info', replicas: 2 },
                { region: null },
            ])
        ).toEqual({ log: 'info', replicas: 2 })
    })

    it('applies per-service overrides over the project merge', () => {
        const manifest = parsed({
            config: {
                managedBy: 'file',
                organization: { region: 'eu' },
                project: { log: 'info' },
                services: { api: { log: 'debug' } },
            },
        })
        const resolved = resolveManifestConfig(manifest)
        expect(resolved.project).toEqual({ region: 'eu', log: 'info' })
        expect(resolved.services.api).toEqual({
            region: 'eu',
            log: 'debug',
        })
    })
})

describe('diff', () => {
    it('is a noop when live state already matches, and apply writes nothing', () => {
        const manifest = parsed()
        const diff = diffManifest(
            convergedState(manifest),
            manifest,
            context(manifest)
        )
        expect(diff.view.noop).toBe(true)
        expect(diff.view.summary.create).toBe(0)
        expect(diff.view.summary.update).toBe(0)
        expect(diff.serviceWrites).toEqual([])
        expect(diff.dependencyWrites.add).toEqual([])
    })

    it('lists deploy-time values instead of diffing them as literals', () => {
        const manifest = parsed({
            services: [
                {
                    ...API,
                    env: {
                        ...API.env,
                        API_URL: '${deployer.PUBLIC_URL}',
                        BACKEND: '${services.db.INTERNAL_URL}',
                    },
                },
                DB,
            ],
        })
        const diff = diffManifest(
            convergedState(manifest),
            manifest,
            context(manifest)
        )
        expect(diff.view.dynamicEnvironment).toEqual([
            {
                service: 'api',
                key: 'API_URL',
                template: '${deployer.PUBLIC_URL}',
            },
            {
                service: 'api',
                key: 'BACKEND',
                template: '${services.db.INTERNAL_URL}',
            },
        ])
        // The template is the stored value, so a converged state writes nothing:
        // changing what it resolves to is a redeploy, not a config diff.
        expect(diff.serviceWrites).toEqual([])
        expect(diff.view.noop).toBe(true)
    })

    it('is idempotent: apply, then plan again is a noop', () => {
        const manifest = parsed()
        const first = diffManifest(
            {
                project: {
                    name: 'old',
                    description: null,
                    baseDomain: null,
                    env: {},
                    lock: null,
                },
                environments: [],
                groups: [],
                projectGroupId: null,
                services: [],
                projectDomains: [],
            },
            manifest,
            { ...context(manifest), lock: null }
        )
        expect(first.view.summary.create).toBeGreaterThan(0)

        const second = diffManifest(
            convergedState(manifest),
            manifest,
            context(manifest)
        )
        expect(second.view.noop).toBe(true)
        expect(second.view.planHash).toBe(
            diffManifest(convergedState(manifest), manifest, context(manifest))
                .view.planHash
        )
    })

    it('reports an env value change as a field diff', () => {
        const manifest = parsed()
        const state = convergedState(manifest)
        state.services[0]!.environmentVariables = { LOG_LEVEL: 'debug' }
        const diff = diffManifest(state, manifest, context(manifest))
        const update = diff.view.changes.find(
            (change) =>
                change.entity === 'service' &&
                change.name === 'api' &&
                change.action === 'update'
        )
        expect(update?.fields.map((field) => field.field)).toContain(
            'env.LOG_LEVEL'
        )
    })

    it('never deletes a service that left the file', () => {
        const manifest = parsed({
            services: [API],
        })
        const state = convergedState(parsed())
        const diff = diffManifest(state, manifest, context(manifest))
        expect(
            diff.view.changes.find(
                (change) =>
                    change.entity === 'service' &&
                    change.name === 'db' &&
                    change.action === 'remove'
            )
        ).toBeDefined()
        expect(diff.view.issues.map((issue) => issue.path)).toContain(
            'services.db'
        )
        expect(diff.serviceWrites.some((write) => write.name === 'db')).toBe(
            false
        )
    })

    it('writes a changed per-edge dependency policy (PROJ-164)', () => {
        const manifest = parsed({
            services: [
                API,
                {
                    ...DB,
                    dependencies: [
                        {
                            service: 'api',
                            mode: 'staging',
                            environment: 'staging',
                            link: { API_URL: '${{api.url}}' },
                        },
                    ],
                },
            ],
        })
        const state = convergedState(
            parsed({
                services: [
                    API,
                    {
                        ...DB,
                        dependencies: [{ service: 'api', mode: 'isolated' }],
                    },
                ],
            })
        )
        const diff = diffManifest(state, manifest, context(manifest))
        expect(diff.dependencyWrites.update).toEqual([
            expect.objectContaining({
                service: 'db',
                dependsOn: 'api',
                targetConfig: expect.objectContaining({ mode: 'staging' }),
            }),
        ])
    })

    it('exposes the preview strategy and resolves a root through the resolver', () => {
        const manifest = parsed({
            preview: { strategy: 'per-branch', ttlHours: 24 },
            services: [
                {
                    ...API,
                    dependsOn: ['db'],
                },
                DB,
            ],
        })
        const diff = diffManifest(convergedState(manifest), manifest, {
            ...context(manifest),
            branch: 'feat/x',
        })
        expect(diff.view.preview?.strategy).toBe('per-branch')
        expect(diff.view.preview?.ttlHours).toBe(24)
        expect(diff.view.preview?.roots[0]?.nodes[0]?.service).toBe('api')
    })

    it('resolves no preview when no environment was requested', () => {
        const manifest = parsed({
            preview: { strategy: 'per-branch', ttlHours: 24 },
            services: [{ ...API, dependsOn: ['db'] }, DB],
        })
        const diff = diffManifest(convergedState(manifest), manifest, {
            projectId: context(manifest).projectId,
            lock: lockFor(manifest),
        })
        expect(diff.view.preview).toBeNull()
    })

    it('never assumes production for a shared dependency without an environment', () => {
        const manifest = parsed({
            services: [{ ...API, dependsOn: ['db'] }, DB],
        })
        const service = manifest.services[0]
        if (!service) throw new Error('expected the API service')
        expect(compilePreviewPolicy(service)).toEqual({
            policy: { backendResolution: { mode: 'shared' } },
            mixed: false,
        })
    })
})

describe('release policies', () => {
    const withRelease = (release: Record<string, unknown>) =>
        parsed({ services: [{ ...API, release }, DB] })

    it('plans a create write and a change when the file declares a policy', () => {
        const manifest = withRelease({ mode: 'tag', tag: 'v*' })
        const diff = diffManifest(
            convergedState(parsed()),
            manifest,
            context(manifest)
        )
        expect(diff.releaseWrites).toHaveLength(1)
        expect(diff.releaseWrites[0]?.service).toBe('api')
        expect(diff.releaseWrites[0]?.policy).toMatchObject({
            mode: 'tag',
            tag: 'v*',
        })
        const change = diff.view.changes.find(
            (entry) => entry.entity === 'release' && entry.name === 'api'
        )
        expect(change?.action).toBe('create')
        expect(change?.fields.map((entry) => entry.field)).toContain('mode')
    })

    it('updates a saved policy and reports the trigger change', () => {
        const before = withRelease({ mode: 'manual' })
        const after = withRelease({ mode: 'tag', tag: 'v*' })
        const diff = diffManifest(convergedState(before), after, context(after))
        expect(diff.releaseWrites).toHaveLength(1)
        expect(diff.releaseWrites[0]?.policy).toMatchObject({ mode: 'tag' })
        const change = diff.view.changes.find(
            (entry) => entry.entity === 'release' && entry.name === 'api'
        )
        expect(change?.action).toBe('update')
        expect(change?.fields).toContainEqual({
            field: 'mode',
            from: 'manual',
            to: 'tag',
        })
        expect(change?.fields).toContainEqual({
            field: 'tag',
            from: '',
            to: 'v*',
        })
    })

    it('is a no-op when the saved policy already matches the file', () => {
        const manifest = withRelease({ mode: 'tag', tag: 'v*' })
        const diff = diffManifest(
            convergedState(manifest),
            manifest,
            context(manifest)
        )
        expect(diff.releaseWrites).toEqual([])
        expect(
            diff.view.changes.find(
                (entry) => entry.entity === 'release' && entry.name === 'api'
            )?.action
        ).toBe('unchanged')
        expect(diff.view.noop).toBe(true)
    })

    it('never deletes a saved policy the file omits', () => {
        const before = withRelease({ mode: 'tag', tag: 'v*' })
        const manifest = parsed()
        const diff = diffManifest(
            convergedState(before),
            manifest,
            context(manifest)
        )
        expect(diff.releaseWrites).toEqual([])
        expect(
            diff.view.changes.some((entry) => entry.entity === 'release')
        ).toBe(false)
    })

    it('round-trips a saved policy through generate and plans a noop', () => {
        const manifest = withRelease({ mode: 'tag', tag: 'v*' })
        const generated = generateManifest(
            convergedState(manifest),
            'placeholder'
        )
        expect(
            generated.manifest.services.find(
                (service) => service.name === 'api'
            )?.release
        ).toMatchObject({ mode: 'tag', tag: 'v*' })
        const reparsed = deployerManifestSchema.parse(generated.manifest)
        const diff = diffManifest(
            convergedState(reparsed),
            reparsed,
            context(reparsed)
        )
        expect(diff.view.noop).toBe(true)
        expect(diff.releaseWrites).toEqual([])
    })

    it('treats a new webhook without a stored secret as a plan error', () => {
        const hook = { id: 'hook-1', name: 'CI', events: ['push'] }
        const manifest = withRelease({
            mode: 'webhook',
            webhooks: [hook],
        })
        const missing = diffManifest(
            convergedState(parsed()),
            manifest,
            context(manifest)
        )
        expect(missing.view.summary.errors).toBeGreaterThan(0)
        expect(
            missing.view.issues.find(
                (issue) => issue.path === 'services.api.release'
            )?.severity
        ).toBe('error')
        expect(missing.releaseWrites).toEqual([])

        const state = convergedState(manifest)
        state.services[0]!.release = releasePolicySchema.parse({
            mode: 'manual',
            webhooks: [{ ...hook, secret: 'super-secret' }],
        })
        const stored = diffManifest(state, manifest, context(manifest))
        expect(stored.view.summary.errors).toBe(0)
        expect(stored.releaseWrites[0]?.policy.mode).toBe('webhook')
        expect(stored.releaseWrites[0]?.policy.webhooks[0]?.secret).toBe(
            'super-secret'
        )
    })
})

const GROUPS = {
    groups: [
        { name: 'platform', description: 'Shared' },
        { name: 'platform/api', parent: 'platform' },
    ],
    services: [{ ...API, group: 'platform/api' }, DB],
}

describe('groups', () => {
    it('plans a create for each declared group, with its depth', () => {
        const manifest = parsed(GROUPS)
        const diff = diffManifest(
            {
                project: {
                    name: 'shop',
                    description: null,
                    baseDomain: null,
                    env: {},
                    lock: null,
                },
                environments: [],
                groups: [],
                projectGroupId: null,
                services: [],
                projectDomains: [],
            },
            manifest,
            { ...context(manifest), lock: null }
        )
        expect(diff.groupWrites.create.map((group) => group.name)).toEqual([
            'platform',
            'platform/api',
        ])
        expect(diff.groupWrites.create.map((group) => group.depth)).toEqual([
            1, 2,
        ])
        expect(
            diff.view.changes.filter(
                (change) =>
                    change.entity === 'group' && change.action === 'create'
            )
        ).toHaveLength(2)
        expect(
            diff.serviceWrites.find((write) => write.name === 'api')?.group
        ).toBe('platform/api')
    })

    it('reports a service group move as a field diff and a group write', () => {
        const before = convergedState(
            parsed({
                groups: [{ name: 'a' }, { name: 'b' }],
                services: [{ ...API, group: 'a' }, DB],
            })
        )
        const manifest = parsed({
            groups: [{ name: 'a' }, { name: 'b' }],
            services: [{ ...API, group: 'b' }, DB],
        })
        const diff = diffManifest(before, manifest, context(manifest))
        const move = diff.view.changes.find(
            (change) =>
                change.entity === 'service' &&
                change.name === 'api' &&
                change.action === 'update'
        )
        expect(move?.fields).toContainEqual({
            field: 'group',
            from: 'a',
            to: 'b',
        })
        expect(
            diff.serviceWrites.find((write) => write.name === 'api')?.group
        ).toBe('b')
    })

    it('refuses to remove a group that still holds services', () => {
        const before = convergedState(
            parsed({
                groups: [{ name: 'ops' }],
                services: [{ ...API, group: 'ops' }, DB],
            })
        )
        const manifest = parsed({ services: [API, DB] })
        const diff = diffManifest(before, manifest, context(manifest))
        const issue = diff.view.issues.find(
            (entry) => entry.path === 'groups.ops'
        )
        expect(issue?.severity).toBe('error')
        expect(diff.view.summary.errors).toBeGreaterThan(0)
        expect(
            diff.view.changes.find(
                (change) =>
                    change.entity === 'group' && change.action === 'remove'
            )
        ).toBeDefined()
        // Removal is never a delete, so there is no group-removal write.
        expect(diff.groupWrites).not.toHaveProperty('remove')
    })
})

describe('generate', () => {
    it('round-trips groups so generate then plan is empty', () => {
        const manifest = parsed(GROUPS)
        const generated = generateManifest(
            convergedState(manifest),
            'placeholder'
        )
        const reparsed = deployerManifestSchema.parse(generated.manifest)
        expect(reparsed.groups.map((group) => group.name)).toEqual([
            'platform',
            'platform/api',
        ])
        expect(reparsed.groups[1]?.parent).toBe('platform')
        expect(
            reparsed.services.find((service) => service.name === 'api')?.group
        ).toBe('platform/api')

        const diff = diffManifest(
            convergedState(reparsed),
            reparsed,
            context(reparsed)
        )
        expect(diff.view.summary.errors).toBe(0)
        expect(diff.view.noop).toBe(true)
    })

    it('round-trips live state with placeholder secrets by default', () => {
        const manifest = parsed()
        const generated = generateManifest(
            convergedState(manifest),
            'placeholder'
        )
        expect(generated.manifest.services[0]?.env?.LOG_LEVEL).toEqual({
            sync: false,
        })
        // The generated file is a valid manifest and plans as a noop.
        const reParsed = deployerManifestSchema.parse(generated.manifest)
        expect(reParsed.services.map((service) => service.name)).toEqual([
            'api',
            'db',
        ])
    })

    it('emits literal env values only when asked', () => {
        const manifest = parsed()
        const generated = generateManifest(convergedState(manifest), 'literal')
        expect(generated.manifest.services[0]?.env?.LOG_LEVEL).toBe('info')
    })
})

describe('file-managed lock', () => {
    it('marks a service and recognises the marker', () => {
        const metadata = serviceManifestMetadata(null, 'abc123')
        expect(isFileManagedServiceMetadata(metadata)).toBe(true)
        expect(isFileManagedServiceMetadata(null)).toBe(false)
    })

    it('recognises a project lock', () => {
        expect(
            isFileManagedProjectMetadata({ manifest: { managed: true } })
        ).toBe(true)
        expect(isFileManagedProjectMetadata({ healthStatus: 'healthy' })).toBe(
            false
        )
    })
})
