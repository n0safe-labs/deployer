import type { Metadata } from 'next'

import { TokenAction } from '../_components/token-action'

/**
 * Landing page of the unsubscribe link in a status update message.
 *
 * Lives OUTSIDE `(app)` for the same reason `/status/[slug]` does: the
 * visitor has no session, `(app)` mounts `AuthGate`, and the root layout has
 * no gate. The token is read here on the server and handed to the client
 * wrapper that spends it; it is never rendered.
 */
export const dynamic = 'force-dynamic'

export function generateMetadata(): Metadata {
    return {
        title: 'Unsubscribe',
        robots: { index: false, follow: false },
    }
}

interface UnsubscribePageProps {
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

function tokenOf(value: string | string[] | undefined): string | null {
    if (typeof value === 'string' && value.trim() !== '') return value
    return null
}

export default async function UnsubscribePage({
    searchParams,
}: UnsubscribePageProps) {
    const params = await searchParams
    return (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:py-14">
            <TokenAction kind="unsubscribe" token={tokenOf(params.token)} />
        </main>
    )
}
