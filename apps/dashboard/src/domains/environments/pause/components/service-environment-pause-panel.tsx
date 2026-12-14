'use client'

import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    EmptyState,
    InlineAlert,
    Panel,
    StatusMark,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useServiceEnvironments } from '@/domains/services/hooks'

import { usePauseEnvironment, useResumeEnvironment } from '../hooks'
import {
    ENVIRONMENT_PAUSE_CONSEQUENCE,
    canPauseEnvironment,
    canResumeEnvironment,
    pauseConfirmation,
    resumeConfirmation,
    toEnvironmentPauseViews,
    type EnvironmentPauseView,
} from '../model'

interface PauseTarget {
    readonly view: EnvironmentPauseView
    readonly action: 'pause' | 'resume'
}

/**
 * The service page's environment pause control (E03).
 *
 * Lists the service's project environments exactly as the
 * service-environments read returns them — paused rows stay visible with a
 * Paused mark (the deploy surfaces must not silently lose them) — and
 * offers Pause/Resume behind a confirm dialog that states the consequence
 * before anything is applied: running services keep serving; new
 * deployments and replica scale changes are refused until resume.
 */
export function ServiceEnvironmentPausePanel({
    serviceId,
    projectId,
}: {
    serviceId: string
    projectId: string
}) {
    const environments = useServiceEnvironments(serviceId)
    const pause = usePauseEnvironment()
    const resume = useResumeEnvironment()
    const [target, setTarget] = useState<PauseTarget | null>(null)

    const views = toEnvironmentPauseViews(environments.data?.environments ?? [])
    const pausedCount = views.filter((view) => view.paused).length
    const copy =
        target === null
            ? null
            : target.action === 'pause'
              ? pauseConfirmation(target.view.name)
              : resumeConfirmation(target.view.name)
    const pending = target?.action === 'pause' ? pause.pending : resume.pending

    return (
        <Panel
            title="Environments"
            meta={
                environments.isPending
                    ? undefined
                    : `${String(views.length)} environment${views.length === 1 ? '' : 's'}${pausedCount > 0 ? `, ${String(pausedCount)} paused` : ''}`
            }
            description={ENVIRONMENT_PAUSE_CONSEQUENCE}
        >
            {environments.isPending ? (
                <p className="text-muted-foreground px-4 py-4 text-sm">
                    Reading environments…
                </p>
            ) : environments.isError ? (
                <div className="px-4 py-4">
                    <InlineAlert tone="warn" title="Couldn’t read environments">
                        {errorMessage(environments.error)}
                    </InlineAlert>
                </div>
            ) : views.length === 0 ? (
                <EmptyState
                    title="No environments for this service yet"
                    hint="Environments are declared on the group above this service."
                />
            ) : (
                <ul className="divide-border divide-y">
                    {views.map((view) => (
                        <li
                            key={view.environmentId}
                            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                        >
                            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                                <StatusMark
                                    tone={view.paused ? 'idle' : 'live'}
                                    word={view.statusLabel}
                                />
                                <span className="font-medium">{view.name}</span>
                                {view.paused ? (
                                    <span className="text-muted-foreground text-sm">
                                        New deployments and replica scale
                                        changes are refused.
                                    </span>
                                ) : view.status ? (
                                    <span className="text-muted-foreground text-sm">
                                        {view.status}
                                    </span>
                                ) : null}
                            </div>
                            {view.paused ? (
                                <Button
                                    size="sm"
                                    disabled={
                                        projectId === '' ||
                                        !canResumeEnvironment(view)
                                    }
                                    loading={resume.pending}
                                    title={
                                        projectId === ''
                                            ? 'Open this service from its project to resume an environment'
                                            : undefined
                                    }
                                    onClick={() => {
                                        setTarget({ view, action: 'resume' })
                                    }}
                                >
                                    Resume
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    disabled={
                                        projectId === '' ||
                                        !canPauseEnvironment(view)
                                    }
                                    loading={pause.pending}
                                    title={
                                        projectId === ''
                                            ? 'Open this service from its project to pause an environment'
                                            : undefined
                                    }
                                    onClick={() => {
                                        setTarget({ view, action: 'pause' })
                                    }}
                                >
                                    Pause
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            <ConfirmDialog
                open={target !== null && copy !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={copy?.title ?? 'Pause environment?'}
                consequence={copy?.consequence ?? ENVIRONMENT_PAUSE_CONSEQUENCE}
                confirmLabel={copy?.confirmLabel ?? 'Pause'}
                destructive={false}
                pending={pending}
                onConfirm={async () => {
                    if (target === null) return
                    const input = {
                        params: {
                            projectId,
                            environmentId: target.view.environmentId,
                        },
                        body: {},
                    }
                    if (target.action === 'pause') {
                        await pause.mutateAsync(input)
                    } else {
                        await resume.mutateAsync(input)
                    }
                }}
            />
        </Panel>
    )
}
