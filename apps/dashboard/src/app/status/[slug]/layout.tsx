import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/**
 * A published status page is meant to be read by people who are not signed in, so it is
 * indexable and carries the page name in its title. The slug is only an address; the
 * status payload is read by the page itself.
 */
export async function generateMetadata({
    params,
}: {
    params: Promise<{ slug: string }>
}): Promise<Metadata> {
    const { slug } = await params
    const name = slug
    return {
        title: `${name} status`,
        description: `Live service status and incident history for ${name}.`,
        openGraph: {
            title: `${name} status`,
            description: `Live service status and incident history for ${name}.`,
            type: 'website',
        },
        alternates: { canonical: `/status/${encodeURIComponent(slug)}` },
    }
}

export default function StatusLayout({ children }: { children: ReactNode }) {
    return children
}
