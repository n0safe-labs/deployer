import { PageBody } from '@/components/dashboard/PageBody'
import { ContentReserve } from '@/components/dashboard/Skeletons'

/**
 * ProjectDetailSkeleton — what the shell's Suspense boundary paints while the
 * URL data resolves.
 *
 * No header bones: the project name is not known yet, and a grey title bar under
 * a real title (or above one) shows the page's identity twice (AUDIT §4.5). The
 * reserve is the loaded body's shape, inside the same measure, so the first row
 * lands where it will stay.
 */
export function ProjectDetailSkeleton() {
    return (
        <PageBody width="standard">
            <ContentReserve
                shape="detail"
                count={3}
                label="Loading project…"
            />
        </PageBody>
    )
}

/**
 * Body-only shape: the content area, no header or tab reserve. The route
 * `loading.tsx` renders inside the layout's real header and section nav, so
 * painting either again would double them.
 */
export function ProjectDetailContentSkeleton() {
    return <ContentReserve shape="detail" count={3} label="Loading project…" />
}
