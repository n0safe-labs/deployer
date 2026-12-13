import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { StatusPageVisitorView } from '@/domains/status-page/visitor-view'
import { readPublicStatusPage } from '@/domains/status-page/read.server'
import { StatusSlug } from '@/routes'

import { SubscribeForm } from './_components/subscribe-form'

interface StatusPageProps {
    params: Promise<{ slug: string }>
}

/**
 * The page reads the BFF at request time; it must not be prerendered at build
 * time, when the API may not be reachable and the published rows do not exist.
 */
export const dynamic = 'force-dynamic'

/**
 * The published status page.
 *
 * It lives OUTSIDE the `(app)` route group on purpose: that group mounts `AuthGate`, and this
 * page is the one screen a visitor must reach without a session. The read runs on the server
 * through the same public BFF procedure a browser would use, so an unknown or unpublished
 * slug answers a real 404 instead of a 200 skeleton.
 */
export async function generateMetadata({
    params,
}: StatusPageProps): Promise<Metadata> {
    const { slug } = await params
    const view = await readPublicStatusPage(decodeURIComponent(slug))
    if (view === null) {
        return {
            title: 'Status page not found',
            description: 'This address is not a published status page.',
            robots: { index: false, follow: false },
        }
    }
    const description =
        view.message === ''
            ? `Live service status and incident history for ${view.title}.`
            : view.message
    return {
        title: `${view.title} status`,
        description,
        alternates: {
            canonical: StatusSlug({ slug: decodeURIComponent(slug) }),
        },
        openGraph: {
            title: `${view.title} status`,
            description,
            type: 'website',
        },
    }
}

export default async function PublicStatusPage({ params }: StatusPageProps) {
    const { slug } = await params
    const view = await readPublicStatusPage(decodeURIComponent(slug))
    if (view === null) notFound()

    return (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:py-14">
            <StatusPageVisitorView view={view} footer />
            <SubscribeForm slug={decodeURIComponent(slug)} />
        </main>
    )
}
