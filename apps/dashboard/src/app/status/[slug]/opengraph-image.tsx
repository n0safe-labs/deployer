import { ImageResponse } from 'next/og'

import { OgCard } from '@/components/og/og-card'

export const alt = 'Deployer service status'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default async function StatusOpengraphImage({
    params,
}: {
    params: Promise<{ slug: string }>
}) {
    const { slug } = await params
    return new ImageResponse(
        <OgCard
            eyebrow="Service status"
            title={slug}
            detail="Live availability, components and incident history."
        />,
        size
    )
}
