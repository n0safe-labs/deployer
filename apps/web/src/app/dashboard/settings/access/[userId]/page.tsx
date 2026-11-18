import { PageFrame } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettingsAccessUserId } from '@/routes'

import { PersonView } from './person-view'

export const metadata = pageMetadata(
    'Person',
    'One account’s platform access, sessions, history and removal'
)

/**
 * Settings → Access → one person.
 *
 * The person is read by id on the client: the route only validates the id, and
 * a read that fails keeps the frame and offers a retry instead of a blank page.
 */
export default AuthDashboardSettingsAccessUserId.Route(
    page<typeof AuthDashboardSettingsAccessUserId.$Infer.Props>(
        {
            fallback: (
                <PageFrame
                    template="detail"
                    eyebrow="Settings · Access"
                    title="Person"
                    description="One account, its platform capabilities, its sessions and the record of what changed."
                    shape="detail"
                    rows={2}
                />
            ),
        },
        (props) => <PersonView userId={props.params.userId} />
    )
)
