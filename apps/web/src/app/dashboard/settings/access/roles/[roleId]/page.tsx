import { PageFrame } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsAccessRolesRoleId } from '@/routes'

import { RoleEditorView } from '../_components/role-editor'

export const metadata = pageMetadata(
    'Role',
    'One platform role: its holders and the capabilities it grants'
)

/** Settings → Access → Roles → one role. Built-ins render read-only with the reason. */
export default AuthDashboardSettingsAccessRolesRoleId.Route(
    page<typeof AuthDashboardSettingsAccessRolesRoleId.$Infer.Props>(
        {
            fallback: (
                <PageFrame
                    template="form"
                    eyebrow="Settings · Access · Roles"
                    title="Role"
                    description="One platform role: its holders and the capabilities it grants."
                    shape="form"
                />
            ),
        },
        (props) => <RoleEditorView roleId={props.params.roleId} />
    )
)
