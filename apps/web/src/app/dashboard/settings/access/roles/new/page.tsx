import { PageFrame, RequiresDesktop } from '@/components/dashboard'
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
            /*
             * A role is a capability matrix, not a form (wave-4/39 §3.3 family
             * C). Authoring one on a phone means scrolling a matrix sideways and
             * toggling grants you cannot see together.
             */
            <RequiresDesktop
                eyebrow="Settings · Access · Roles"
                title="Creating a role needs a desktop"
                reason="A role is a capability matrix with a rank and a name that cannot change afterwards. The matrix does not fit a phone, and a grant you cannot see beside its peers is a grant you did not mean to give."
            >
                <RoleEditorView />
            </RequiresDesktop>
        )
    )
)
