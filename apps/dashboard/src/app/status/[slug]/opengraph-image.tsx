import { ImageResponse } from 'next/og'

import { OgCard } from '@/components/og/og-card'
import { readPublicStatusPage } from '@/domains/status-page/read.server'

export const alt = 'Deployer service status'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default async function StatusOpengraphImage({
    params,
}: {
    params: Promise<{ slug: string }>
}) {
    const { slug } = await params
    // The card names the published page, not the raw address: a slug is not a
    // product name, and an unknown one must not be dressed up as one.
    const view = await readPublicStatusPage(decodeURIComponent(slug)).catch(
        () => null
    )
    return new ImageResponse(
        <OgCard
            eyebrow="Service status"
            title={view?.title ?? 'Status page'}
            detail={
                view?.message === undefined || view.message === ''
                    ? 'Live availability, components and incident history.'
                    : view.message
            }
        />,
        size
    )
}
