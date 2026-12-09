import { describe, expect, it } from 'vitest'

import type {
    TemplateConfigView,
    TemplateVersionConfigManifest,
    TemplateVersionDescriptor,
} from '@deployer/bff-contracts'
import type {
    TemplateInstallation,
    TemplateVersionTransform,
} from '@deployer/contracts-entities'

import {
    changePath,
    compatibilitySummary,
    configOverrideEnv,
    diffTemplateConfig,
    humanizeConfigPath,
    installationOverrideCount,
    installationStanding,
    latestVersionForKind,
    missingRequiredConfig,
    sourceVersionForInstallation,
    templateMigrationOf,
    templateVersionStanding,
    upgradeTargetFor,
    validationSummary,
    versionChangesBetween,
    versionPickerOptions,
    versionStandingView,
    withTemplateVersions,
    type TemplateEntry,
} from './model'

const transform = (
    overrides: Partial<TemplateVersionTransform>
): TemplateVersionTransform => ({
    id: 'step',
    kind: 'app',
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    direction: 'up',
    title: 'A step',
    operations: [],
    introducesBreakingChange: false,
    ...overrides,
})

const descriptor = (
    overrides: Partial<TemplateVersionDescriptor>
): TemplateVersionDescriptor => ({
    templateId: '00000000-0000-4000-8000-000000000001',
    version: '1.0.0',
    status: 'active',
    releasedAt: null,
    changelog: null,
    breaking: false,
    deprecated: false,
    installable: true,
    source: 'builtin',
    registry: null,
    requirements: null,
    config: {
        image: 'nginx:1.27-alpine',
        command: [],
        args: [],
        env: {},
        generatedSecrets: {},
        mounts: [],
    },
    ...overrides,
})

const manifest = (
    overrides: Partial<TemplateVersionConfigManifest>
): TemplateVersionConfigManifest => ({
    id: 'manifest',
    kind: 'app',
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    title: 'A step',
    changelog: null,
    breaking: false,
    changes: [],
    migrations: [],
    ...overrides,
})

const configView = (
    overrides: Partial<TemplateConfigView> = {}
): TemplateConfigView => ({
    groups: [],
    defaults: {},
    required: [],
    generated: [],
    editable: [],
    ...overrides,
})

const installation = (
    overrides: Partial<TemplateInstallation> = {}
): TemplateInstallation => ({
    id: '00000000-0000-4000-8000-000000000010',
    templateId: '00000000-0000-4000-8000-000000000001',
    templateKey: 'web',
    templateVersion: '1.0.0',
    projectId: '00000000-0000-4000-8000-000000000020',
    environmentId: null,
    serviceId: null,
    deploymentId: null,
    name: 'web',
    status: 'installed',
    metadata: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
})

const entry: TemplateEntry = {
    id: '00000000-0000-4000-8000-000000000001',
    key: 'web',
    name: 'Web',
    description: '',
    about: '',
    kind: 'app',
    category: 'app',
    version: '1.0.0',
    versions: [],
    latestVersion: '1.0.0',
    official: true,
    tags: [],
    services: [],
    variables: [],
    requires: null,
}

describe('template version standing', () => {
    const transforms = [
        transform({ id: 'a', toVersion: '1.1.0' }),
        transform({ id: 'b', fromVersion: '1.1.0', toVersion: '2.0.0' }),
        transform({
            id: 'down',
            fromVersion: '2.0.0',
            toVersion: '1.1.0',
            direction: 'down',
        }),
    ]

    it('finds the newest version each kind reaches', () => {
        expect(latestVersionForKind(transforms, 'app')).toBe('2.0.0')
        expect(latestVersionForKind(transforms, 'database')).toBeNull()
    })

    it('names an outdated, current, ahead or unknown template', () => {
        expect(templateVersionStanding('1.0.0', '2.0.0')).toBe('outdated')
        expect(templateVersionStanding('2.0.0', '2.0.0')).toBe('current')
        expect(templateVersionStanding('3.0.0', '2.0.0')).toBe('ahead')
        expect(templateVersionStanding('1.0.0', null)).toBe('unknown')
    })

    it('only offers an upgrade when the installation matches the stored template version', () => {
        expect(
            installationStanding(
                { templateVersion: '1.0.0', metadata: null },
                '1.0.0',
                '2.0.0'
            )
        ).toBe('outdated')
        expect(
            installationStanding(
                { templateVersion: '2.0.0', metadata: null },
                '2.0.0',
                '2.0.0'
            )
        ).toBe('current')
        expect(
            installationStanding(
                { templateVersion: '0.9.0', metadata: null },
                '1.0.0',
                '2.0.0'
            )
        ).toBe('mismatch')
        expect(
            installationStanding(
                { templateVersion: '1.0.0', metadata: null },
                '1.0.0',
                null
            )
        ).toBe('unknown')
    })
})

const migrationMetadata = (
    fromVersion = '1.0.0',
    toVersion = '2.0.0'
): Record<string, unknown> => ({
    migration: {
        fromVersion,
        toVersion,
        transformIds: [],
        appliedAt: '2026-01-02T00:00:00.000Z',
    },
})

describe('installation standing after a migration', () => {
    const latest = '2.0.0'

    it('flags a migrated installation whose service was not rolled', () => {
        expect(
            installationStanding(
                { templateVersion: '2.0.0', metadata: migrationMetadata() },
                '2.0.0',
                latest
            )
        ).toBe('config-pending')
    })

    it('keeps a never-migrated installation current at the latest version', () => {
        expect(
            installationStanding(
                { templateVersion: '2.0.0', metadata: null },
                '2.0.0',
                latest
            )
        ).toBe('current')
        expect(
            installationStanding(
                { templateVersion: '2.0.0', metadata: {} },
                '2.0.0',
                latest
            )
        ).toBe('current')
    })

    it('keeps a migrated but older installation outdated', () => {
        expect(
            installationStanding(
                {
                    templateVersion: '1.1.0',
                    metadata: migrationMetadata('1.0.0', '1.1.0'),
                },
                '1.1.0',
                latest
            )
        ).toBe('outdated')
    })

    it('does not treat a malformed migration as a pending config', () => {
        const malformed: (Record<string, unknown> | null)[] = [
            null,
            {},
            { migration: '1.0.0 -> 2.0.0' },
            { migration: { fromVersion: '1.0.0' } },
            { migration: { fromVersion: '', toVersion: '2.0.0' } },
            { migration: { fromVersion: 1, toVersion: '2.0.0' } },
        ]
        for (const metadata of malformed) {
            expect(
                installationStanding(
                    { templateVersion: '2.0.0', metadata },
                    '2.0.0',
                    latest
                )
            ).toBe('current')
        }
    })
})

describe('template migration metadata', () => {
    it('reads only a complete from/to pair', () => {
        expect(templateMigrationOf(migrationMetadata())).toEqual({
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
        })
        expect(templateMigrationOf(undefined)).toBeNull()
        expect(templateMigrationOf(null)).toBeNull()
        expect(templateMigrationOf({})).toBeNull()
        expect(templateMigrationOf({ migration: [] })).toBeNull()
        expect(
            templateMigrationOf({ migration: { fromVersion: '1.0.0' } })
        ).toBeNull()
        expect(
            templateMigrationOf({
                migration: { fromVersion: ' ', toVersion: '2.0.0' },
            })
        ).toBeNull()
        expect(
            templateMigrationOf({
                migration: { fromVersion: '1.0.0', toVersion: 2 },
            })
        ).toBeNull()
    })
})

describe('template summaries', () => {
    it('never calls an unknown compatibility result compatible', () => {
        const unknown = compatibilitySummary({
            compatible: false,
            status: 'unknown',
            reasons: [],
            warnings: ['The node did not report its architecture'],
            checks: [],
            evaluated: {},
        })
        expect(unknown).toMatchObject({ tone: 'idle', word: 'Unknown' })
        expect(unknown.warnings).toHaveLength(1)

        const failed = compatibilitySummary({
            compatible: false,
            status: 'incompatible',
            reasons: ['The node reports arm64'],
            warnings: [],
            checks: [],
            evaluated: {},
        })
        expect(failed.tone).toBe('fault')
        expect(failed.word).toBe('Incompatible')
    })

    it('counts validation errors and warnings separately', () => {
        const invalid = validationSummary({
            valid: false,
            structuralValid: true,
            semanticValid: false,
            issues: [
                {
                    code: 'error',
                    message: 'broken',
                    severity: 'error',
                    path: [],
                },
                {
                    code: 'warning',
                    message: 'check',
                    severity: 'warning',
                    path: [],
                },
            ],
        })
        expect(invalid).toEqual({
            tone: 'fault',
            word: 'Invalid',
            errors: 1,
            warnings: 1,
        })
        expect(validationSummary(undefined).word).toBe('Not checked')
    })
})

describe('template config diff', () => {
    it('reports leaf paths and the before/after values', () => {
        expect(
            diffTemplateConfig(
                { env: { PORT: '3000' }, port: null },
                { env: {}, port: 3000 }
            )
        ).toEqual([
            { path: ['env', 'PORT'], change: 'removed', before: '3000' },
            { path: ['port'], change: 'changed', before: null, after: 3000 },
        ])
    })

    it('adds paths and names array indexes readably', () => {
        const changes = diffTemplateConfig(
            { mounts: [] },
            { mounts: [{ target: '/data', readOnly: false }] }
        )
        expect(changes).toEqual([
            {
                path: ['mounts'],
                change: 'changed',
                before: [],
                after: [{ target: '/data', readOnly: false }],
            },
        ])
        expect(changePath(['mounts', 0, 'target'])).toBe('mounts[0].target')
    })

    it('humanizes a path without losing the raw form', () => {
        expect(humanizeConfigPath(['env'])).toBe('Environment variables')
        expect(humanizeConfigPath(['env', 'PORT'])).toBe(
            'Environment variable PORT'
        )
        expect(humanizeConfigPath(['generatedSecrets'])).toBe(
            'Generated secrets'
        )
        expect(humanizeConfigPath(['generatedSecrets', 'DB_PASSWORD'])).toBe(
            'Generated secret DB_PASSWORD'
        )
        expect(humanizeConfigPath(['port'])).toBe('Container port')
        expect(humanizeConfigPath(['mounts'])).toBe('Volumes')
        expect(humanizeConfigPath(['mounts', 0, 'target'])).toBe('Volumes')
        expect(humanizeConfigPath(['volumeSizeGb'])).toBe('Volume size (GB)')
        expect(humanizeConfigPath(['unknownField'])).toBe('unknownField')
        expect(humanizeConfigPath([])).toBe('config')
    })
})

describe('template version timeline', () => {
    it('sorts a key timeline and takes its newest stored row as latest', () => {
        const withVersions = withTemplateVersions(entry, [
            descriptor({ version: '1.0.0' }),
            descriptor({ templateId: 'row-2', version: '2.0.0' }),
        ])
        expect(withVersions.versions.map((version) => version.version)).toEqual(
            ['2.0.0', '1.0.0']
        )
        expect(withVersions.latestVersion).toBe('2.0.0')
        expect(withTemplateVersions(entry, []).latestVersion).toBe('1.0.0')
    })

    it('names each standing once', () => {
        expect(versionStandingView('current', '2.0.0', '2.0.0')).toEqual({
            tone: 'live',
            word: 'Latest 2.0.0',
        })
        expect(versionStandingView('outdated', '1.0.0', '2.0.0')).toEqual({
            tone: 'idle',
            word: 'Update available: 2.0.0',
        })
        expect(versionStandingView('ahead', '3.0.0', '2.0.0')).toEqual({
            tone: 'idle',
            word: 'Newer than the catalogue: 3.0.0',
        })
        expect(versionStandingView('unknown', '1.0.0', null)).toEqual({
            tone: 'idle',
            word: 'Version not checked',
        })
        expect(versionStandingView('current', '1.0.0', null).word).toBe(
            'Current'
        )
    })

    it('labels picker rows and keeps legacy rows selectable', () => {
        const options = versionPickerOptions([
            descriptor({ version: '2.0.0', changelog: 'New image' }),
            descriptor({ templateId: 'row-2', version: '1.1.0' }),
            descriptor({
                templateId: 'row-1',
                version: '1.0.0',
                installable: false,
            }),
        ])
        expect(options.map((option) => option.label)).toEqual([
            '2.0.0 (current)',
            '1.1.0',
            '1.0.0 (legacy)',
        ])
        expect(options[0]?.description).toBe('New image')
        expect(options[1]?.description).toBeUndefined()
    })

    it('finds the manifests inside a version jump in order', () => {
        const manifests = [
            manifest({
                id: 'b',
                fromVersion: '1.1.0',
                toVersion: '2.0.0',
            }),
            manifest({
                id: 'a',
                fromVersion: '1.0.0',
                toVersion: '1.1.0',
            }),
            manifest({
                id: 'c',
                fromVersion: '2.0.0',
                toVersion: '2.1.0',
            }),
        ]
        expect(
            versionChangesBetween(manifests, '1.0.0', '2.0.0').map(
                (step) => step.id
            )
        ).toEqual(['a', 'b'])
        expect(
            versionChangesBetween(manifests, '1.1.0', '2.1.0').map(
                (step) => step.id
            )
        ).toEqual(['b', 'c'])
        expect(versionChangesBetween(manifests, '2.0.0', '2.0.0')).toEqual([])
        expect(versionChangesBetween(manifests, '2.1.0', '1.0.0')).toEqual([])
        expect(
            versionChangesBetween(
                [
                    manifest({
                        id: 'out',
                        fromVersion: '2.0.0',
                        toVersion: '2.1.0',
                    }),
                ],
                '1.0.0',
                '2.0.0'
            )
        ).toEqual([])
    })
})

describe('installation upgrade target', () => {
    const versions = [
        descriptor({ templateId: 'row-3', version: '2.0.0' }),
        descriptor({ templateId: 'row-2', version: '1.1.0' }),
        descriptor({ templateId: 'row-1', version: '1.0.0' }),
    ]
    const transforms = [
        transform({ id: 'one', fromVersion: '1.0.0', toVersion: '1.1.0' }),
        transform({ id: 'two', fromVersion: '1.1.0', toVersion: '2.0.0' }),
    ]
    const source = installation({
        templateId: 'row-1',
        templateVersion: '1.0.0',
    })

    it('matches the installation source row before its version', () => {
        expect(
            sourceVersionForInstallation(versions, {
                templateId: 'row-2',
                templateVersion: '9.9.9',
            })?.version
        ).toBe('1.1.0')
        expect(
            sourceVersionForInstallation(versions, {
                templateId: 'missing',
                templateVersion: '1.0.0',
            })?.templateId
        ).toBe('row-1')
        expect(
            sourceVersionForInstallation(versions, {
                templateId: 'missing',
                templateVersion: '0.1.0',
            })
        ).toBeNull()
    })

    it('finds the highest row a registered path reaches', () => {
        expect(
            upgradeTargetFor(versions, transforms, 'app', source)
        ).toMatchObject({
            source: { version: '1.0.0' },
            target: { version: '2.0.0' },
        })
    })

    it('never offers a row without a registered path', () => {
        expect(
            upgradeTargetFor(versions, [transforms[0]!], 'app', source)?.target
                .version
        ).toBe('1.1.0')
        expect(upgradeTargetFor(versions, [], 'app', source)).toBeNull()
    })

    it('requires the installation own source row', () => {
        expect(
            upgradeTargetFor(
                [descriptor({ templateId: 'row-3', version: '2.0.0' })],
                transforms,
                'app',
                source
            )
        ).toBeNull()
    })

    it('only follows up-transforms of the same kind', () => {
        expect(
            upgradeTargetFor(
                versions,
                [
                    transform({
                        id: 'down',
                        fromVersion: '1.0.0',
                        toVersion: '2.0.0',
                        direction: 'down',
                    }),
                ],
                'app',
                source
            )
        ).toBeNull()
        expect(
            upgradeTargetFor(
                versions,
                transforms.map((step) => ({
                    ...step,
                    kind: 'database' as const,
                })),
                'app',
                source
            )
        ).toBeNull()
    })

    it('skips a target row that is not installable', () => {
        const legacy = versions.map((version) =>
            version.version === '2.0.0'
                ? { ...version, installable: false }
                : version
        )
        expect(
            upgradeTargetFor(legacy, transforms, 'app', source)?.target.version
        ).toBe('1.1.0')
    })
})

describe('install config review', () => {
    const view = configView({
        defaults: { PORT: '80', LOG_LEVEL: 'info' },
        required: ['PORT', 'API_KEY', 'DB_PASSWORD'],
        generated: ['DB_PASSWORD'],
        editable: ['PORT', 'LOG_LEVEL', 'API_KEY'],
    })

    it('submits only real overrides, never a default or a generated key', () => {
        expect(
            configOverrideEnv(view, {
                PORT: '80',
                LOG_LEVEL: 'debug',
                API_KEY: 'abc',
                DB_PASSWORD: 'generated-value',
                EMPTY: '   ',
            })
        ).toEqual({ LOG_LEVEL: 'debug', API_KEY: 'abc' })
    })

    it('blocks a required value with no default and no override', () => {
        expect(missingRequiredConfig(view, {})).toEqual(['API_KEY'])
        expect(
            missingRequiredConfig(view, { PORT: '8080', API_KEY: 'abc' })
        ).toEqual([])
        expect(
            missingRequiredConfig(
                configView({ required: ['TOKEN'], generated: ['TOKEN'] }),
                {}
            )
        ).toEqual([])
        expect(
            missingRequiredConfig(
                configView({ required: ['PORT'], defaults: { PORT: '80' } }),
                {}
            )
        ).toEqual([])
    })

    it('counts recorded operator overrides defensively', () => {
        expect(
            installationOverrideCount({
                metadata: { envOverrideKeys: ['A', 'B', 3] },
            })
        ).toBe(2)
        expect(installationOverrideCount({ metadata: null })).toBe(0)
        expect(
            installationOverrideCount({ metadata: { envOverrideKeys: 'A' } })
        ).toBe(0)
        expect(installationOverrideCount({ metadata: {} })).toBe(0)
    })
})
