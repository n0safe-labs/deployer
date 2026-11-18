import { Context, Effect } from 'effect'

import type { PreviewTemplateConfig } from '@deployer/contracts-entities'

/**
 * Preview environment overlay (DEPLOY-105 / PROJ-034).
 *
 * A preview runs the same service with a preview-scoped environment: the
 * preview row carries its own values (`preview_environments.environment_variables`)
 * and the preview template decides how they combine with the base.
 *
 * Pure: it only combines two maps, so it needs no port and cannot fail.
 */
export type PreviewEnvOverlayStrategy =
    PreviewTemplateConfig['envOverlayStrategy']

export type PreviewEnvOverlayServiceShape = {
    readonly applyOverlay: (
        baseEnv: Record<string, string>,
        overlayEnv: Record<string, string>,
        strategy: PreviewEnvOverlayStrategy
    ) => Effect.Effect<Record<string, string>>
}

export class PreviewEnvOverlayService extends Context.Service<
    PreviewEnvOverlayService,
    PreviewEnvOverlayServiceShape
>()('shared/PreviewEnvOverlayService') {
    static readonly live = class PreviewEnvOverlayServiceImpl implements PreviewEnvOverlayServiceShape {
        applyOverlay(
            baseEnv: Record<string, string>,
            overlayEnv: Record<string, string>,
            strategy: PreviewEnvOverlayStrategy
        ): ReturnType<PreviewEnvOverlayServiceShape['applyOverlay']> {
            return Effect.sync(() => {
                switch (strategy) {
                    case 'inherit':
                        return { ...baseEnv }
                    case 'merge':
                        return { ...baseEnv, ...overlayEnv }
                    case 'replace':
                        return { ...overlayEnv }
                }
            })
        }
    }
}
