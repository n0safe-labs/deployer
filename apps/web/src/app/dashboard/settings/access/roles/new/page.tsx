import { PageFrame } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsAccessRolesNew } from '@/routes'

import { RoleEditorView } from '../_components/role-editor'

export const metadata = pageMetadata(
    'New role',
    'A custom platform role: label, rank and capabilities'
)

/** Settings → Access → Roles → New. The name is set here once and never changes. */
export default AuthDashboardSettingsAccessRolesNew.Route(
    page(
        {
            fallback: (
                <PageFrame
                    template="form"
                    eyebrow="Settings · Access · Roles"
                    title="New role"
                    description="A custom platform role. The name is what accounts store, so it cannot change later."
                    shape="form"
                />
            ),
        },
        (_props: typeof AuthDashboardSettingsAccessRolesNew.$Infer.Props) => (
            <RoleEditorView />
        )
    )
)
