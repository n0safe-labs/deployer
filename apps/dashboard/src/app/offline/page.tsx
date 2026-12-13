import { Button, PageHeader } from '@deployer/ui/dashboard'

import { App } from '@/routes'

import type { Metadata } from 'next'

export const metadata: Metadata = {
    title: 'Offline',
    description: 'The console is offline and read-only.',
}

/**
 * The one page a navigation falls back to with no cached copy. It is static on
 * purpose: no session read, no query hook, no auth client, so the service worker can
 * precache it and it renders even when the API is unreachable.
 */
export default function OfflinePage() {
    return (
        <main className="bg-background text-foreground mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-6 px-6 py-12">
            <PageHeader
                title="Offline"
                description="This console is showing its read-only offline mode."
            />
            <section className="space-y-4">
                <p>
                    The network is unreachable, so nothing here is live. A page
                    you already opened may be shown from a cache; its contents
                    are only as current as the last time this browser loaded it.
                </p>
                <p className="text-muted-foreground">
                    Reading is allowed. Approving, rejecting, deploying, rolling
                    back, editing or revealing a secret is refused with the
                    typed <code className="font-mono">offline_read_only</code>{' '}
                    answer. Nothing is queued and nothing is reported as saved.
                </p>
                <p className="text-muted-foreground">
                    Reconnect, then reload. If you are on a phone, open the app
                    again from the home screen; the worker will fetch the
                    current version as soon as the network returns.
                </p>
            </section>
            <div>
                <Button asChild variant="primary">
                    <a href={App()}>Try again</a>
                </Button>
            </div>
        </main>
    )
}
