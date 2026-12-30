import { describe, expect, it } from 'vitest'

import { isExtensionRefused } from './errors'
import { parseExtensionManifest, type ExtensionManifest } from './manifest'
import { resolveContributions, type InstalledExtension } from './resolve'

function manifest(
    id: string,
    version: string,
    contributions: Record<string, unknown> = {},
    runs: unknown = { class: 'declarative' }
): ExtensionManifest {
    return parseExtensionManifest({
        manifestVersion: 1,
        id,
        name: id,
        version,
        publisher: {
            id: id.split('.')[0] ?? 'deployer',
            displayName: 'Publisher',
        },
        description: 'Test extension.',
        license: 'Apache-2.0',
        engines: { platform: '^1.4.0', protocol: 1 },
        kinds: ['builder'],
        runs,
        access: {},
        config: { version: 1 },
        contributions,
    })
}

function install(
    overrides: Partial<InstalledExtension> & { manifest: ExtensionManifest }
): InstalledExtension {
    return {
        installId: 'install-1',
        enabled: true,
        converged: true,
        config: {},
        ...overrides,
    }
}

describe('resolveContributions', () => {
    it('resolves enabled and converged installs only', () => {
        const active = manifest('deployer.active', '1.0.0', {
            builders: [{ id: 'active-builder', label: 'Active' }],
        })
        const disabled = manifest('deployer.disabled', '1.0.0', {
            builders: [{ id: 'disabled-builder', label: 'Disabled' }],
        })
        const degraded = manifest('deployer.degraded', '1.0.0', {
            builders: [{ id: 'degraded-builder', label: 'Degraded' }],
        })

        const result = resolveContributions([
            install({ installId: 'i-active', manifest: active }),
            install({
                installId: 'i-disabled',
                manifest: disabled,
                enabled: false,
            }),
            install({
                installId: 'i-degraded',
                manifest: degraded,
                converged: false,
            }),
        ])

        expect(result.contributions).toEqual([
            {
                kind: 'builder',
                extensionId: 'deployer.active',
                version: '1.0.0',
                installId: 'i-active',
                id: 'active-builder',
                order: 0,
                origin: 'extension',
            },
        ])
        expect(result.shadowed).toEqual([])
        expect(result.refused).toHaveLength(1)
        expect(isExtensionRefused(result.refused[0])).toBe(true)
        expect(result.refused[0]?.reason).toBe('not-converged')
        expect(result.refused[0]?.extensionId).toBe('deployer.degraded')
    })

    it('orders deploy hooks by order then id and middleware kinds by phase then id', () => {
        const hooksA = manifest('deployer.hooks-a', '1.0.0', {
            deployHooks: [
                {
                    id: 'late',
                    label: 'Late',
                    stage: 'after_release',
                    order: 10,
                },
                {
                    id: 'early',
                    label: 'Early',
                    stage: 'before_build',
                    order: 0,
                },
            ],
        })
        const hooksB = manifest(
            'deployer.hooks-b',
            '1.0.0',
            {
                deployHooks: [
                    {
                        id: 'middle',
                        label: 'Middle',
                        stage: 'before_release',
                        order: 5,
                    },
                ],
                middlewareKinds: [
                    {
                        id: 'zeta',
                        label: 'Zeta',
                        version: 1,
                        traefikKey: 'headers',
                        phase: 3,
                    },
                    {
                        id: 'alpha',
                        label: 'Alpha',
                        version: 1,
                        traefikKey: 'headers',
                        phase: 1,
                    },
                ],
            },
            { class: 'in-process', entry: '@deployer/ext-hooks' }
        )

        const result = resolveContributions([
            install({ installId: 'i-a', manifest: hooksA }),
            install({ installId: 'i-b', manifest: hooksB }),
        ])

        const hooks = result.contributions.filter(
            (item) => item.kind === 'deploy-hook'
        )
        expect(hooks.map((item) => item.id)).toEqual([
            'early',
            'middle',
            'late',
        ])
        expect(hooks.map((item) => item.order)).toEqual([0, 5, 10])

        const middleware = result.contributions.filter(
            (item) => item.kind === 'middleware-kind'
        )
        expect(middleware.map((item) => item.id)).toEqual(['alpha', 'zeta'])
        expect(middleware.map((item) => item.order)).toEqual([1, 3])
    })

    it('resolves higher semver as winner and reports the shadowed loser', () => {
        const lower = manifest('deployer.lower', '1.2.0', {
            builders: [{ id: 'shared', label: 'Lower' }],
        })
        const higher = manifest('deployer.higher', '1.10.0', {
            builders: [{ id: 'shared', label: 'Higher' }],
        })

        const result = resolveContributions([
            install({
                installId: 'install-z',
                manifest: lower,
            }),
            install({
                installId: 'install-a',
                manifest: higher,
            }),
        ])

        expect(result.contributions).toHaveLength(1)
        expect(result.contributions[0]).toMatchObject({
            kind: 'builder',
            id: 'shared',
            extensionId: 'deployer.higher',
            version: '1.10.0',
        })
        expect(result.shadowed).toEqual([
            {
                kind: 'builder',
                id: 'shared',
                winner: { extensionId: 'deployer.higher', version: '1.10.0' },
                loser: { extensionId: 'deployer.lower', version: '1.2.0' },
            },
        ])
    })

    it('breaks equal-version conflicts by higher install id', () => {
        const first = manifest('deployer.first', '1.0.0', {
            builders: [{ id: 'shared', label: 'First' }],
        })
        const second = manifest('deployer.second', '1.0.0', {
            builders: [{ id: 'shared', label: 'Second' }],
        })

        const result = resolveContributions([
            install({ installId: 'install-a', manifest: first }),
            install({ installId: 'install-z', manifest: second }),
        ])

        expect(result.contributions).toHaveLength(1)
        expect(result.contributions[0]?.extensionId).toBe('deployer.second')
        expect(result.contributions[0]?.installId).toBe('install-z')
        expect(result.shadowed[0]?.loser).toEqual({
            extensionId: 'deployer.first',
            version: '1.0.0',
        })
    })

    it('maps panels and CLI commands to their contribution ids', () => {
        const manifestWithUi = manifest('deployer.panel', '1.0.0', {
            panels: [
                {
                    id: 'canary',
                    label: 'Canary',
                    icon: 'git-branch',
                    route: '/extensions/deployer.panel/canary',
                    view: {
                        blocks: [
                            {
                                type: 'markdown',
                                source: 'Hello',
                            },
                        ],
                    },
                },
            ],
            cliCommands: [
                {
                    name: 'canary-status',
                    summary: 'Show canary status.',
                    procedure: 'releases.list',
                },
            ],
        })

        const result = resolveContributions([
            install({ installId: 'i-ui', manifest: manifestWithUi }),
        ])

        expect(
            result.contributions.find((item) => item.kind === 'dashboard-panel')
        ).toMatchObject({ id: 'canary' })
        expect(
            result.contributions.find((item) => item.kind === 'cli-command')
        ).toMatchObject({ id: 'canary-status' })
    })
})
