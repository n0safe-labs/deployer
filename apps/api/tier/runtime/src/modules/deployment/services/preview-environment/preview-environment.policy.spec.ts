import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { PreviewEnvOverlayService } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'

import { RuntimeForbidden } from '../../../../core/runtime.errors'

import {
    assertPreviewForkAllowed,
    previewEnvironmentOverlay,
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
