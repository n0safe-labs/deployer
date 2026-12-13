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
import { AppLink } from '@/lib/nav/app-link'
import { SettingsIntegrations } from '@/routes'

/**
 * Where GitHub sends the browser after the app is installed (or an update is
 * accepted, or an organisation owner is asked to approve a request).
 *
 * GitHub may answer with one of three `setup_action` values:
 * - `install` — a new installation with an `installation_id`;
 * - `update` — the installed app's repository selection changed, same id;
 * - `request` — an owner must approve the request; there is no installation id.
 */
export default function GithubInstallCallbackPage() {
    const search = useSearchParams()
    const installationId = search.get('installation_id') ?? ''
    const appName = search.get('appName') ?? ''
    const state = search.get('state') ?? ''
    const setupAction = search.get('setup_action') ?? 'install'
    const finish = useFinishGithubInstall()
    const started = useRef(false)

    useEffect(() => {
        // No nonce, no mutation: the server refuses a flow it did not start.
        if (
            started.current ||
            installationId === '' ||
            appName === '' ||
            state === ''
        )
            return
        started.current = true
        finish.mutate({ appName, installationId, state })
    }, [installationId, appName, state, finish])

    const back = (
        <Button asChild variant="secondary">
            <AppLink href={SettingsIntegrations()}>
                Back to Git providers
            </AppLink>
        </Button>
    )

    if (setupAction === 'request' && installationId === '') {
        return (
            <Panel title="Installation requested" padded>
                <div className="space-y-4">
                    <p className="text-sm">
                        GitHub sent the request to the organisation owner. Once
                        it is approved, install the app again from Git providers
                        so the platform records the installation id.
                    </p>
                    {back}
                </div>
            </Panel>
        )
    }

    if (installationId === '' || appName === '' || state === '') {
        return (
            <Panel title="GitHub installation" padded>
                <InlineAlert
                    tone="warn"
                    title="This page opens from GitHub"
                    action={back}
                >
                    GitHub sends you here after you install an app, with the
                    short-lived installation state. Open it again from Git
                    providers; this page cannot record an installation without
                    it. If the app is already installed, the installation
                    webhook records it automatically — open the app to check its
                    repositories.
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
                        {setupAction === 'update'
                            ? 'The installation changed on GitHub and the recorded id still matches. '
                            : 'The platform can now list the repositories the installation can see. '}
                        Open the integration to check the repositories it
                        reaches.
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
