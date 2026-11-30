import { DeviceView } from './_components/device-view'

import type { Metadata } from 'next'

export const metadata: Metadata = {
    title: 'Approve device',
    description: 'Approve a device or agent request as your account',
}

export default function Page() {
    return <DeviceView />
}
