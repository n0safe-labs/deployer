import { PageFrame, RequiresDesktop } from '@/components/dashboard'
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
        (props) => (
            /*
             * Editing a role is the permission matrix (wave-4/39 §3.1). A phone
             * can read the role list; it cannot safely toggle grants.
             */
            <RequiresDesktop
                eyebrow="Settings · Access · Roles"
                title="Editing a role needs a desktop"
                reason="Grants are a matrix of capabilities by resource. On a phone the columns are off-screen, so a toggle is a guess. Open the role list on a desktop to change it."
            >
                <RoleEditorView roleId={props.params.roleId} />
            </RequiresDesktop>
        )
    )
)
