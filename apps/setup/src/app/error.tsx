'use client'

import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
} from '@deployer/ui/dashboard'

import { SetupShell } from '@/components/shell/setup-shell'

/**
 * The last resort: something in the page itself threw. Setup state lives in the orchestrator, not
 * in this tab, so reloading is always safe and loses nothing but the unsent form.
 */
export default function SetupError({
    error,
    reset,
}: {
    error: Error & { digest?: string }
    reset: () => void
}) {
    return (
        <SetupShell>
            <PageFrame>
                <PageHeader title="This page hit a problem" />
                <InlineAlert
                    tone="danger"
                    title="The setup page could not render"
                    action={
                        <Button variant="primary" onClick={reset}>
                            Try again
                        </Button>
                    }
                >
                    {error.message || 'An unexpected error stopped the page.'}{' '}
                    Nothing was changed on this server by this error. If it
                    keeps happening, reload the page, or read the setup service
                    log.
                </InlineAlert>
            </PageFrame>
        </SetupShell>
    )
}
