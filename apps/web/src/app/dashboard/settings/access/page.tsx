import { PageFrame } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsAccess } from '@/routes'

import { AccessView } from './access-view'

export const metadata = pageMetadata(
    'Access',
    'People, the platform role each holds, invitations and custom roles'
)

/**
 * Settings → Access.
 *
 * No loader: the directory is paged from the URL (`?q=`, `?role=`,
 * `?status=`, `?page=`), and a prefetch would have to guess the operator's
 * filters. The view owns the first read and its states.
 */
export default AuthDashboardSettingsAccess.Route(
    page(
        {
            fallback: (
                <PageFrame
                    template="list"
                    eyebrow="Settings · Access"
                    title="Access"
                    description="Who can sign in, the platform role each person holds, and the roles those answers come from."
                    shape="table"
                    rows={8}
                />
            ),
        },
        (_props: typeof AuthDashboardSettingsAccess.$Infer.Props) => (
            <AccessView />
        )
    )
)
