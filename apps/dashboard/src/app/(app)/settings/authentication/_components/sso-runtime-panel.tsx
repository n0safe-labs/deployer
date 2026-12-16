'use client'

import { RefreshCw } from 'lucide-react'

import {
    Button,
    InlineAlert,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    describeSsoReloadOutcome,
    describeSsoStatus,
} from '@/domains/identity-sso/models/sso-status-model'
import {
    useReloadSsoProviders,
    useSsoStatus,
} from '@/domains/identity-sso/hooks'

/** Runtime revision / loaded state and the typed reload action. */
export function SsoRuntimePanel({
    fallbackStatus,
}: {
    fallbackStatus?: Parameters<typeof describeSsoStatus>[0]
}) {
    const query = useSsoStatus()
    const reload = useReloadSsoProviders()
    const status = query.data ?? fallbackStatus ?? null
    const view = describeSsoStatus(status)
    const outcome =
        reload.data === undefined ? null : describeSsoReloadOutcome(reload.data)

    return (
        <Panel
            title="Runtime load status"
            description="Provider changes bump the catalogue revision. The auth runtime records what it last loaded; a reload either applies it or reports that a restart is required."
            padded
        >
            <div className="space-y-4">
                {view === null ? (
                    <p className="text-muted-foreground text-sm">
                        Runtime status is unavailable.
                    </p>
                ) : (
                    <div className="space-y-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusMark tone={view.tone} word={view.label} />
                            <span className="text-muted-foreground">
                                Catalogue revision {status?.revision ?? 0} ·
                                loaded revision {status?.loadedRevision ?? 0}
                            </span>
                        </div>
                        <p className="text-muted-foreground">{view.detail}</p>
                        {status?.runtimes.length ? (
                            <ul className="divide-y rounded-md border">
                                {status.runtimes.map((runtime) => (
                                    <li
                                        key={runtime.id}
                                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                                    >
                                        <span className="font-mono">
                                            {runtime.runtimeId}
                                        </span>
                                        <span>
                                            {runtime.service}
                                            {runtime.nodeId === null
                                                ? ''
                                                : ` · ${runtime.nodeId}`}{' '}
                                            · rev {runtime.loadedRevision} ·{' '}
                                            {runtime.status}
                                        </span>
                                        <span>
                                            {runtime.loadedAt === null ? (
                                                'never loaded'
                                            ) : (
                                                <>
                                                    loaded{' '}
                                                    <Time
                                                        value={runtime.loadedAt}
                                                    />
                                                </>
                                            )}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </div>
                )}
                {outcome === null ? null : (
                    <InlineAlert
                        tone={
                            outcome.tone === 'fault'
                                ? 'danger'
                                : outcome.tone === 'motion'
                                  ? 'warn'
                                  : 'info'
                        }
                        title={outcome.title}
                    >
                        {outcome.body}
                    </InlineAlert>
                )}
                {reload.error ? (
                    <InlineAlert tone="danger" title="Reload refused">
                        {reload.error instanceof Error
                            ? reload.error.message
                            : 'The identity service refused the reload.'}
                    </InlineAlert>
                ) : null}
                <Button
                    variant="secondary"
                    loading={reload.isPending}
                    onClick={() => {
                        reload.mutate()
                    }}
                >
                    <RefreshCw aria-hidden />
                    Reload providers
                </Button>
            </div>
        </Panel>
    )
}
