import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'

/**
 * The words a deploy confirm needs. Pure so the dialog only renders them: what
 * source will be built, and whether the saved config is the one being shipped.
 *
 * Nothing here decides the target — `resolveDeployTarget` owns that — and
 * nothing invents a previous run; the caller passes the newest success of the
 * SAME service and environment, or `null`.
 */

export type DeploySourceKind = 'commit' | 'image' | 'upload' | 'custom'

export interface DeploySourceDescription {
    kind: DeploySourceKind
    /** Names exactly what the trigger will build. */
    label: string
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

/** `https://github.com/acme/api.git` → `acme/api`; an unknown shape stays as-is. */
function repositoryName(url: string): string {
    const path = url
        .replace(/^[a-z]+:\/\//i, '')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '')
    const segments = path.split('/').filter((part) => part.length > 0)
    return segments.length > 1
        ? segments.slice(-2).join('/')
        : (segments[0] ?? url)
}

/** What the trigger's source will build, in the operator's terms. */
export function describeDeploySource(
    source: DeploymentTriggerSource
): DeploySourceDescription {
    switch (source.sourceType) {
        case 'github':
        case 'gitlab': {
            const ref =
                text(source.commitSha)?.slice(0, 7) ??
                text(source.branch) ??
                'default branch'
            return {
                kind: 'commit',
                label: `${ref} from ${repositoryName(source.repositoryUrl)}`,
            }
        }
        case 'upload':
            return {
                kind: 'upload',
                label:
                    text(source.fileName) ??
                    text(source.uploadPath) ??
                    text(source.uploadId) ??
                    'an uploaded bundle',
            }
        case 'custom': {
            const config = source.customData ?? {}
            const image = text(config.image)
            if (image !== null) return { kind: 'image', label: image }
            const url = text(config.sourceUrl)
            if (url !== null) return { kind: 'custom', label: url }
            return {
                kind: 'custom',
                label: 'the saved provider configuration',
            }
        }
    }
}

/**
 * The warning shown when the configuration buffer has unsaved edits. The deploy
 * ships the SAVED config, so the confirm says so and the button says which.
 */
export function unsavedConfigWarning(dirtyCount: number): string | null {
    if (dirtyCount <= 0) return null
    return `${String(dirtyCount)} unsaved configuration ${dirtyCount === 1 ? 'change is' : 'changes are'} not deployed. This ships the saved configuration.`
}
