import { ImageResponse } from 'next/og'

import { OgCard } from '@/components/og/og-card'

export const alt = 'Sign in to the Deployer console'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function SignInOpengraphImage() {
    return new ImageResponse(
        <OgCard
            eyebrow="Console"
            title="Ship it. Watch it land."
            detail="Sign in to deploy, observe and recover your platform."
        />,
        size
    )
}
