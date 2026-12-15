import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    applyPreviewDependencyBindings,
    assertPreviewRunSafe,
    injectPreviewLinks,
    isOwnedPreviewMode,
    parsePreviewLinkReference,
    parsePreviewRunPlan,
    previewResourceName,
} from './preview-run.plan'

const dependency = (
    key: string,
    overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
    key,
    serviceId: '00000000-0000-4000-8000-000000000001',
    dependsOn: [],
    mode: 'isolated',
    seed: 'none',
    ...overrides,
})

const plan = (overrides: Record<string, unknown> = {}) => ({
    projectId: '00000000-0000-4000-8000-0000000000aa',
    rootKey: 'web',
    dependencies: [dependency('db'), dependency('web', { dependsOn: ['db'] })],
    links: { db: { DATABASE_URL: 'postgres://preview/db' } },
    ...overrides,
})

describe('preview run plan (PROJ-164 consumption)', () => {
    it('accepts a resolved plan and reports its shape', () => {
        const parsed = parsePreviewRunPlan(plan())
        expect(parsed.rootKey).toBe('web')
        expect(parsed.dependencies).toHaveLength(2)
        // A plan written before `kind` existed stays a service; a database says so.
        expect(
            parsed.dependencies.map((dependency) => dependency.kind)
        ).toEqual(['service', 'service'])
        expect(
            parsePreviewRunPlan(
                plan({
                    dependencies: [
                        dependency('db', { kind: 'database' }),
                        dependency('web', { dependsOn: ['db'] }),
                    ],
                })
            ).dependencies[0]?.kind
        ).toBe('database')
    })

    it('refuses an invalid plan instead of guessing', () => {
        expect(() => parsePreviewRunPlan({ rootKey: 'web' })).toThrow(
            RuntimeInvalid
        )
    })

    it('never seeds or clones a SHARED database', () => {
        expect(() => {
            assertPreviewRunSafe(
                parsePreviewRunPlan(
                    plan({
                        dependencies: [
                            dependency('db', {
                                mode: 'shared',
                                seed: 'latest-backup',
                            }),
                            dependency('web', { dependsOn: ['db'] }),
                        ],
                    })
                )
            )
        }).toThrow(/never cloned or seeded/)
    })

    it('allows seeding a resource the run creates', () => {
        const parsed = parsePreviewRunPlan(
            plan({
                dependencies: [
                    dependency('db', { mode: 'ephemeral', seed: 'schema' }),
                    dependency('web', { dependsOn: ['db'] }),
                ],
            })
        )
        expect(() => {
            assertPreviewRunSafe(parsed)
        }).not.toThrow()
    })

    it('refuses an owned mode with no service to deploy', () => {
        const parsed = parsePreviewRunPlan(
            plan({
                dependencies: [
                    dependency('db', { serviceId: null }),
                    dependency('web', { dependsOn: ['db'] }),
                ],
            })
        )
        expect(() => {
            assertPreviewRunSafe(parsed)
        }).toThrow(/names no serviceId/)
    })

    it('refuses a dependency on a key the plan does not name', () => {
        const parsed = parsePreviewRunPlan(
            plan({
                dependencies: [dependency('web', { dependsOn: ['ghost'] })],
            })
        )
        expect(() => {
            assertPreviewRunSafe(parsed)
        }).toThrow(/unknown 'ghost'/)
    })

    it('refuses a link for a key the plan does not name', () => {
        const parsed = parsePreviewRunPlan(plan({ links: { ghost: {} } }))
        expect(() => {
            assertPreviewRunSafe(parsed)
        }).toThrow(/unknown dependency/)
    })

    it('derives run-scoped resource names, so two previews cannot collide', () => {
        const a = previewResourceName('aaaaaaaa-1111', 'db')
        const b = previewResourceName('bbbbbbbb-2222', 'db')
        expect(a).not.toBe(b)
        expect(a).toBe('preview-aaaaaaaa-db')
    })

    it('injects only the links of the keys the deployment depends on', () => {
        const merged = injectPreviewLinks({
            base: { KEEP: 'yes', DATABASE_URL: 'staging' },
            links: {
                db: { DATABASE_URL: 'preview-db' },
                api: { API_URL: 'preview-api' },
            },
            dependsOnKeys: ['db'],
        })
        expect(merged).toEqual({ KEEP: 'yes', DATABASE_URL: 'preview-db' })
    })

    it('classifies ownership by mode', () => {
        expect(isOwnedPreviewMode('isolated')).toBe(true)
        expect(isOwnedPreviewMode('ephemeral')).toBe(true)
        expect(isOwnedPreviewMode('shared')).toBe(false)
        expect(isOwnedPreviewMode('staging')).toBe(false)
        expect(isOwnedPreviewMode('external')).toBe(false)
    })

    it('reads a whole-value link reference, and only that form', () => {
        expect(parsePreviewLinkReference('${{api.url}}')).toEqual({
            service: 'api',
            field: 'url',
        })
        expect(parsePreviewLinkReference('${{dep.db.internalUrl}}')).toEqual({
            service: 'db',
            field: 'internalUrl',
        })
        // A concrete value is not a reference; an interpolated one is not a
        // whole-value reference and must not be treated as one.
        expect(parsePreviewLinkReference('https://api.example.com')).toBeNull()
        expect(parsePreviewLinkReference('https://x/${{api.url}}')).toBeNull()
    })
})

describe('applyPreviewDependencyBindings (F05)', () => {
    it('overrides mode/seed/externalUrl and merges linkConfig', () => {
        const bound = applyPreviewDependencyBindings(
            parsePreviewRunPlan(plan()),
            [
                {
                    dependencyKey: 'db',
                    dependencyServiceId: null,
                    mode: 'ephemeral',
                    seed: 'schema',
                    externalUrl: null,
                    linkConfig: { DATABASE_URL: 'postgres://ephemeral/db' },
                },
            ]
        )
        const db = bound.dependencies.find((entry) => entry.key === 'db')
        expect(db).toMatchObject({ mode: 'ephemeral', seed: 'schema' })
        expect(bound.links.db).toEqual({
            DATABASE_URL: 'postgres://ephemeral/db',
        })
    })

    it('refuses unknown keys, seeded reused modes and missing external url', () => {
        const parsed = parsePreviewRunPlan(plan())
        expect(() =>
            applyPreviewDependencyBindings(parsed, [
                {
                    dependencyKey: 'ghost',
                    dependencyServiceId: null,
                    mode: 'shared',
                    seed: 'none',
                    externalUrl: null,
                    linkConfig: null,
                },
            ])
        ).toThrow(/unknown dependency/)
        expect(() =>
            applyPreviewDependencyBindings(parsed, [
                {
                    dependencyKey: 'db',
                    dependencyServiceId: null,
                    mode: 'shared',
                    seed: 'latest-backup',
                    externalUrl: null,
                    linkConfig: null,
                },
            ])
        ).toThrow(/does not own/)
        expect(() =>
            applyPreviewDependencyBindings(parsed, [
                {
                    dependencyKey: 'db',
                    dependencyServiceId: null,
                    mode: 'external',
                    seed: 'none',
                    externalUrl: null,
                    linkConfig: null,
                },
            ])
        ).toThrow(/no externalUrl/)
    })
})
