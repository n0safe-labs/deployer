import { InviteView } from './_components/invite-view'

import type { Metadata } from 'next'

export const metadata: Metadata = {
    title: 'Accept invitation',
    description: 'Set a password with an invitation link',
}

export default function Page() {
    return <InviteView />
}
