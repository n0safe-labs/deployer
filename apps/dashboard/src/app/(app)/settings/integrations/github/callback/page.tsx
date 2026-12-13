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

import { useFinishGithubManifest } from '@/domains/integrations/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { SettingsIntegrations } from '@/routes'

/**
 * Where GitHub sends the browser after it creates the app: it carries a one-time code.
 * The code is exchanged exactly once, so the call is guarded against a second run.
 */
export default function GithubCallbackPage() {
    const search = useSearchParams()
    const code = search.get('code') ?? ''
    const state = search.get('state') ?? ''
    const finish = useFinishGithubManifest()
    const started = useRef(false)

    useEffect(() => {
        if (started.current || code === '' || state === '') return
        started.current = true
        finish.mutate({ code, state })
    }, [code, state, finish])

    const back = (
        <Button asChild variant="secondary">
            <AppLink href={SettingsIntegrations()}>
                Back to Git providers
            </AppLink>
        </Button>
    )

    if (code === '' || state === '') {
        return (
            <Panel title="GitHub app" padded>
                <InlineAlert
                    tone="warn"
                    title="This page opens from GitHub"
                    action={back}
                >
                    GitHub sends you here after you create an app. Start from
                    Git providers and choose Create GitHub app.
                </InlineAlert>
            </Panel>
        )
    }

    if (finish.isError) {
        return (
            <Panel title="GitHub app" padded>
                <InlineAlert
                    tone="danger"
                    title="The GitHub app was not saved"
                    action={back}
                >
                    {errorMessage(finish.error)} The code works once, so start
                    again from Git providers.
                </InlineAlert>
            </Panel>
        )
    }

    if (finish.isSuccess) {
        const { app, installUrl, htmlUrl } = finish.data
        return (
            <Panel title={`${app.name} is saved`} padded>
                <div className="space-y-4">
                    <p className="text-sm">
                        The app exists on GitHub and on this platform. Install
                        it on the account or organisation whose repositories you
                        deploy; the platform records the installation when
                        GitHub sends you back.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {installUrl === null ? null : (
                            <Button asChild variant="primary">
                                <a href={installUrl}>Install on GitHub</a>
                            </Button>
                        )}
                        {htmlUrl === null ? null : (
                            <Button asChild variant="secondary">
                                <a
                                    href={htmlUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    Open the app on GitHub
                                </a>
                            </Button>
                        )}
                        {back}
                    </div>
                </div>
            </Panel>
        )
    }

    return (
        <Panel title="GitHub app" padded>
            <Spinner label="Saving the app GitHub created" />
        </Panel>
    )
}
