import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { resolvePreviewPolicy } from '@deployer/runtime-contracts'
import { PreviewEnvOverlayService } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'

import { RuntimeForbidden } from '../../../../core/runtime.errors'


import {
    assertDeploymentPreviewPolicyAllowed,
    assertPreviewForkAllowed,
    assertPreviewRunPolicy,
    previewEnvironmentOverlay,
    resolveDeploymentPreviewPolicy,
    resolvePreviewEnvironmentPolicy,
} from './preview-environment.policy'

const policy = (settings: Record<string, unknown> | null) =>
    resolvePreviewEnvironmentPolicy(settings)

describe('preview environment policy (DEPLOY-105 / DEPLOY-106)', () => {
    it('defaults fork pull request previews to OFF', () => {
        expect(policy(null).allowForkPrPreviews).toBe(false)
        expect(policy({}).allowForkPrPreviews).toBe(false)
        expect(policy({ allowForkPrPreviews: 'yes' }).allowForkPrPreviews).toBe(
            false
        )
        expect(policy({ allowForkPrPreviews: true }).allowForkPrPreviews).toBe(
            true
        )
    })

    it('refuses a fork preview until the project opts in', () => {
        expect(() => {
            assertPreviewForkAllowed({
                policy: policy(null),
                environment: 'preview',
                isFork: true,
            })
        }).toThrow(RuntimeForbidden)

        expect(() => {
            assertPreviewForkAllowed({
                policy: policy({ allowForkPrPreviews: true }),
                environment: 'preview',
                isFork: true,
            })
        }).not.toThrow()
    })

    it('does not gate a same-repository pull request or a non-preview deploy', () => {
        expect(() => {
            assertPreviewForkAllowed({
                policy: policy(null),
                environment: 'preview',
                isFork: false,
            })
        }).not.toThrow()
        expect(() => {
            assertPreviewForkAllowed({
                policy: policy(null),
                environment: 'production',
                isFork: true,
            })
        }).not.toThrow()
    })

    it('merges preview-scoped values over the base for a trusted preview', () => {
        expect(
            previewEnvironmentOverlay({
                base: { DATABASE_URL: 'production', KEEP: '1' },
                overlay: { DATABASE_URL: 'preview', PREVIEW_ONLY: '1' },
                isFork: false,
            })
        ).toEqual({
            base: { DATABASE_URL: 'production', KEEP: '1' },
            overlay: { DATABASE_URL: 'preview', PREVIEW_ONLY: '1' },
            strategy: 'merge',
        })
    })

    it('never carries production values into a fork preview', () => {
        expect(
            previewEnvironmentOverlay({
                base: { DATABASE_URL: 'production', API_SECRET: 's3cret' },
                overlay: { DATABASE_URL: 'preview' },
                isFork: true,
            })
        ).toEqual({ base: {}, overlay: {}, strategy: 'replace' })
    })

    it('feeds the overlay service so a preview runs with its own values', async () => {
        const overlay = new PreviewEnvOverlayService.live()
        const applied = previewEnvironmentOverlay({
            base: { DATABASE_URL: 'production', KEEP: '1' },
            overlay: { DATABASE_URL: 'preview' },
            isFork: false,
        })
        const environment = await Effect.runPromise(
            overlay.applyOverlay(
                applied.base,
                applied.overlay,
                applied.strategy
            )
        )
        expect(environment).toEqual({ DATABASE_URL: 'preview', KEEP: '1' })
    })
})

describe('canonical preview policy enforcement (F05)', () => {
    const policy = (settings: Record<string, unknown> | null = null) =>
        resolveDeploymentPreviewPolicy({ settings })

    it('resolves group preview settings and refuses disabled/unsafe policy', () => {
        expect(
            resolveDeploymentPreviewPolicy({
                settings: { 'previews.enabled': false },
            })
        ).toMatchObject({ enabled: false, source: 'group' })
        expect(() => {
            assertDeploymentPreviewPolicyAllowed({
                policy: policy({ 'previews.enabled': false }),
                environment: 'preview',
                isFork: false,
            })
        }).toThrow(/previews_disabled/)
        expect(() => {
            assertDeploymentPreviewPolicyAllowed({
                policy: policy({
                    'previews.baseline': 'production',
                    'previews.dependencies': 'read-write',
                }),
                environment: 'preview',
                isFork: false,
            })
        }).toThrow(/preview_policy_production_write_refused/)
        // Non-preview deployments are never gated by preview policy.
        expect(() => {
            assertDeploymentPreviewPolicyAllowed({
                policy: policy({ 'previews.enabled': false }),
                environment: 'production',
                isFork: false,
            })
        }).not.toThrow()
    })

    it('applies preview-scoped, inherit-baseline and none secrets policies', () => {
        const base = { DATABASE_URL: 'production', API_SECRET: 's3cret' }
        const overlay = { PREVIEW_FLAG: '1' }
        expect(
            previewEnvironmentOverlay({
                base,
                overlay,
                isFork: false,
                secretsPolicy: 'inherit-baseline',
                bindingValues: { PREVIEW_TOKEN: 'p' },
            })
        ).toEqual({
            base,
            overlay: { PREVIEW_FLAG: '1', PREVIEW_TOKEN: 'p' },
            strategy: 'merge',
        })
        expect(
            previewEnvironmentOverlay({
                base,
                overlay,
                isFork: false,
                secretsPolicy: 'preview-scoped',
                bindingValues: { PREVIEW_TOKEN: 'p' },
            })
        ).toEqual({
            base: {},
            overlay: { PREVIEW_FLAG: '1', PREVIEW_TOKEN: 'p' },
            strategy: 'merge',
        })
        expect(
            previewEnvironmentOverlay({
                base,
                overlay,
                isFork: false,
                secretsPolicy: 'none',
                bindingValues: { PREVIEW_TOKEN: 'p' },
            })
        ).toEqual({
            base: {},
            overlay: { PREVIEW_FLAG: '1' },
            strategy: 'merge',
        })
    })

    it('withholds unclassified baseline secrets and allows explicit classified keys', () => {
        const base = {
            DATABASE_URL: 'postgres://production',
            API_SECRET: 's3cret',
            PUBLIC_URL: 'https://example.com',
        }
        const overlay = { PREVIEW_FLAG: '1' }
        const classification = {
            PUBLIC_URL: 'non-secret' as const,
            DATABASE_URL: 'secret' as const,
        }
        // preview-scoped keeps only explicitly classified non-secret baseline keys.
        expect(
            previewEnvironmentOverlay({
                base,
                overlay,
                isFork: false,
                secretsPolicy: 'preview-scoped',
                secretClassification: classification,
                bindingValues: { PREVIEW_TOKEN: 'p' },
            })
        ).toEqual({
            base: { PUBLIC_URL: 'https://example.com' },
            overlay: { PREVIEW_FLAG: '1', PREVIEW_TOKEN: 'p' },
            strategy: 'merge',
        })
        // inherit-baseline without explicit classification keeps legacy behaviour.
        expect(
            previewEnvironmentOverlay({
                base,
                overlay,
                isFork: false,
                secretsPolicy: 'inherit-baseline',
            }).base
        ).toEqual(base)
        // With explicit classification, only allow-listed secrets + non-secret inherit.
        expect(
            previewEnvironmentOverlay({
                base,
                overlay,
                isFork: false,
                secretsPolicy: 'inherit-baseline',
                secretClassification: classification,
                secretInheritance: {
                    mode: 'allow-list',
                    allowKeys: ['DATABASE_URL'],
                },
            })
        ).toEqual({
            base: {
                DATABASE_URL: 'postgres://production',
                PUBLIC_URL: 'https://example.com',
            },
            overlay,
            strategy: 'merge',
        })
        // Preview overrides win over the inherited baseline value.
        expect(
            previewEnvironmentOverlay({
                base,
                overlay: { DATABASE_URL: 'postgres://preview' },
                isFork: false,
                secretsPolicy: 'inherit-baseline',
                secretClassification: classification,
                secretInheritance: {
                    mode: 'allow-list',
                    allowKeys: ['DATABASE_URL'],
                },
            })
        ).toMatchObject({
            base: {
                DATABASE_URL: 'postgres://production',
                PUBLIC_URL: 'https://example.com',
            },
            overlay: { DATABASE_URL: 'postgres://preview' },
        })
    })

    it('preserves sealed references, baseline-bound bindings and fork isolation', () => {
        const sealedRef = '${{secrets.api-token}}'
        expect(
            previewEnvironmentOverlay({
                base: { API_TOKEN: sealedRef, OTHER: 'value' },
                overlay: {},
                isFork: false,
                secretsPolicy: 'inherit-baseline',
                secretClassification: {
                    API_TOKEN: 'sealed',
                    OTHER: 'secret',
                },
                secretInheritance: {
                    mode: 'allow-list',
                    allowKeys: ['API_TOKEN'],
                },
                bindingValues: {
                    API_TOKEN: sealedRef,
                    BASELINE_ONLY: 'inherit-me',
                },
                bindingClassification: { API_TOKEN: 'sealed' },
                bindingInheritFromBaseline: { BASELINE_ONLY: true },
            })
        ).toEqual({
            base: { API_TOKEN: sealedRef },
            overlay: { API_TOKEN: sealedRef },
            strategy: 'merge',
        })
        expect(
            previewEnvironmentOverlay({
                base: { API_TOKEN: sealedRef },
                overlay: { PREVIEW: '1' },
                isFork: true,
                secretsPolicy: 'inherit-baseline',
                secretClassification: { API_TOKEN: 'sealed' },
                secretInheritance: { mode: 'all', allowKeys: [] },
                bindingValues: { API_TOKEN: sealedRef },
            })
        ).toEqual({ base: {}, overlay: {}, strategy: 'replace' })
    })

    it('enforces dependency access and provides for preview runs', () => {
        const basePlan = {
            projectId: '00000000-0000-4000-8000-0000000000aa',
            rootKey: 'web',
            dependencies: [
                {
                    key: 'db',
                    serviceId: '00000000-0000-4000-8000-000000000001',
                    dependsOn: [],
                    mode: 'isolated' as const,
                    kind: 'database' as const,
                    seed: 'none' as const,
                },
                {
                    key: 'web',
                    serviceId: '00000000-0000-4000-8000-000000000002',
                    dependsOn: ['db'],
                    mode: 'isolated' as const,
                    kind: 'service' as const,
                    seed: 'none' as const,
                },
            ],
            links: {},
        }
        const readOnly = resolvePreviewPolicy({
            groupSettings: { 'previews.dependencies': 'read-only' },
        })
        expect(() => {
            assertPreviewRunPolicy({
                policy: readOnly,
                plan: basePlan,
                dependencyProvides: [],
            })
        }).toThrow(/previews\.dependencies/)
        const namespaced = resolvePreviewPolicy({
            groupSettings: { 'previews.dependencies': 'namespaced' },
        })
        expect(() => {
            assertPreviewRunPolicy({
                policy: namespaced,
                plan: basePlan,
                dependencyProvides: [],
            })
        }).not.toThrow()
        expect(() => {
            assertPreviewRunPolicy({
                policy: namespaced,
                plan: basePlan,
                dependencyProvides: [
                    {
                        serviceId: '00000000-0000-4000-8000-000000000001',
                        provides: {
                            peer: false,
                            own: false,
                            shared: [],
                            namespaceBy: null,
                        },
                    },
                ],
            })
        }).toThrow(/previews\.provides/)
        expect(() => {
            assertPreviewRunPolicy({
                policy: namespaced,
                plan: basePlan,
                dependencyProvides: [
                    {
                        serviceId: '00000000-0000-4000-8000-000000000001',
                        provides: { peer: false },
                    },
                ],
            })
        }).toThrow(/preview_policy_provides_invalid/)
    })
})
