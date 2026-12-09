import { ImageResponse } from 'next/og'

import { OgCard } from '@/components/og/og-card'

/** The default social card: every route inherits it until a public one overrides it. */
export const alt = 'Deployer — self-hosted deployment platform'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function OpengraphImage() {
    return new ImageResponse(
        <OgCard
            eyebrow="Deployer"
            title="Ship it. Watch it land."
            detail="Deploy, observe and recover a self-hosted platform from one console."
        />,
        size
    )
}
