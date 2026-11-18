import { PageFrame, RequiresDesktop } from '@/components/dashboard'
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
        (props) => (
            /*
             * One account's administration: role changes, session revocation,
             * suspend and removal (wave-4/39 §3.1). The person's facts are
             * readable from the card at `/settings/access`; the destructive
             * half is desktop-only.
             */
            <RequiresDesktop
                eyebrow="Settings · Access"
                title="Account administration needs a desktop"
                reason="This page changes a person's role, revokes their sessions and can remove the account. The phone shows who they are in the list; it does not hold the buttons that take their access away."
            >
                <PersonView userId={props.params.userId} />
            </RequiresDesktop>
        )
    )
)
