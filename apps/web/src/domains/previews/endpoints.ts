import { orpc } from '@/lib/orpc'

/**
 * Preview environment endpoints (WEB-048 / PROJ-073).
 *
 * The preview lifecycle is owned by fleet: the list is the `preview_environments`
 * read model joined to the deployment behind each preview, and extend/destroy
 * are the two operator actions.
 */
export const previewEndpoints = {
    listProject: orpc.previews.listProjectPreviews,
    extend: orpc.previews.extendPreview,
    destroy: orpc.previews.destroyPreview,
} as const

export type PreviewEndpoints = typeof previewEndpoints
