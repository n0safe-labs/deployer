'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useRef } from 'react'

import {
    Button,
    errorMessage,
    InlineAlert,
    Panel,
    Spinner,
} from '@deployer/ui/dashboard'

import { useFinishGithubInstall } from '@/domains/integrations/hooks'
import { AppLink } from '@/lib/app-link'

/** Where GitHub sends the browser after the app is installed, with the installation id. */
export default function GithubInstallCallbackPage() {
    const search = useSearchParams()
    const installationId = search.get('installation_id') ?? ''
    const appName = search.get('appName') ?? ''
    const finish = useFinishGithubInstall()
    const started = useRef(false)

    useEffect(() => {
        if (started.current || installationId === '' || appName === '') return
        started.current = true
        finish.mutate({ appName, installationId })
    }, [installationId, appName, finish])

    const back = (
        <Button asChild variant="secondary">
            <AppLink href="/settings/integrations">
                Back to Git providers
            </AppLink>
        </Button>
    )

    if (installationId === '' || appName === '') {
        return (
            <Panel title="GitHub installation" padded>
                <InlineAlert
                    tone="warn"
                    title="This page opens from GitHub"
                    action={back}
                >
                    GitHub sends you here after you install an app. Install it
                    from Git providers.
                </InlineAlert>
            </Panel>
        )
    }
    if (finish.isError) {
        return (
            <Panel title="GitHub installation" padded>
                <InlineAlert
                    tone="danger"
                    title="The installation was not recorded"
                    action={back}
                >
                    {errorMessage(finish.error)} Install the app again from Git
                    providers.
                </InlineAlert>
            </Panel>
        )
    }
    if (finish.isSuccess) {
        return (
            <Panel title={`${finish.data.appName} is installed`} padded>
                <div className="space-y-4">
                    <p className="text-sm">
                        The platform can now list the repositories the
                        installation can see. Press Check on the app to confirm.
                    </p>
                    {back}
                </div>
            </Panel>
        )
    }
    return (
        <Panel title="GitHub installation" padded>
            <Spinner label="Recording the installation" />
        </Panel>
    )
}
