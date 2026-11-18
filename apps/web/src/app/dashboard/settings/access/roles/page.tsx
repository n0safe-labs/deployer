import { PageFrame } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsAccessRoles } from '@/routes'

import { RolesView } from './roles-view'

export const metadata = pageMetadata(
    'Roles',
    'Every platform capability against every role'
)

/** Settings → Access → Roles: one matrix, no dialogs, no glossary. */
export default AuthDashboardSettingsAccessRoles.Route(
    page(
        {
            fallback: (
                <PageFrame
                    template="list"
                    eyebrow="Settings · Access"
                    title="Roles"
                    description="One matrix: every capability the platform declares, against every platform role the catalogue holds."
                    shape="table"
                    rows={6}
                />
            ),
        },
        (_props: typeof AuthDashboardSettingsAccessRoles.$Infer.Props) => (
            <RolesView />
        )
    )
)
