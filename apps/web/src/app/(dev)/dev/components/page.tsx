import { notFound } from 'next/navigation'

import { DevComponents } from '@/routes'

import { DevGallery } from './_components/gallery'
import { galleryEnabled } from './_utils/gallery-enabled'

import type { Metadata } from 'next'

export const metadata: Metadata = {
    title: 'Component & state gallery',
    robots: { index: false, follow: false },
}

/**
 * `/dev/components` — the design-system gallery (proposal 30, C1).
 *
 * Lives in the `(dev)` route group, so it renders under the root layout only:
 * no dashboard shell, no session, no query — a gallery that cannot fail
 * because a read failed. `galleryEnabled()` decides reachability; production
 * answers 404 unless the operator opts in.
 */
export default DevComponents.Route(function DevComponentsPage() {
    if (!galleryEnabled()) notFound()
    return <DevGallery />
})
