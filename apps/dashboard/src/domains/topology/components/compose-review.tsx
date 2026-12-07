'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    InlineAlert,
    Panel,
    Sheet,
    SheetContent,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { bestDetection } from '@/domains/source/detect'
import { AppLink } from '@/lib/app-link'
import { orpcClient } from '@/lib/orpc'

import { composeServicesFromDetection } from '../compose'
import {
    composeChanged,
    describeComposeDiff,
    describeComposeSource,
    snapshotOfCompose,
    type ComposeSnapshot,
    type ComposeSource,
} from '../compose-source'
import { acceptServiceComposeReview, recordServiceComposeCheck } from '../state'
import { topologyStore } from '../store'

/** Five minutes is long enough to survive a tab switch, short enough to notice a push. */
const CHECK_AFTER_MS = 5 * 60_000

type CheckState =
    | { kind: 'idle' }
    | { kind: 'checking' }
    | { kind: 'checked'; changed: boolean }
    | { kind: 'failed'; reason: string }

/**
 * Read the compose file the service was imported from, at the branch recorded with it.
 * The detector already parses a compose file for the Builder, so this is the same answer
 * the import used; a missing file becomes an empty snapshot, which the diff reports as
 * every service removed.
 */
export async function readComposeSnapshot(
    source: ComposeSource
): Promise<ComposeSnapshot> {
    const data = await orpcClient.integrations.githubDetect({
        params: { id: source.appId, owner: source.owner, repo: source.repo },
        query: {
            ...(source.branch.trim() === ''
                ? {}
                : { ref: source.branch.trim() }),
            composeFile: source.path,
        },
    })
    const best = bestDetection(data)
    const config = best?.config
    const services = composeServicesFromDetection(config ?? {})
    return snapshotOfCompose(config?.composeFile ?? source.path, services)
}

/**
 * The compose source of a service, and the gate. While a newer file exists that no reviewer
 * has accepted, the panel says so and the release button on the page stays disabled.
 */
export function ComposeSourcePanel({
    projectId,
    serviceId,
    source,
}: {
    projectId: string
    serviceId: string
    source: ComposeSource
}) {
    const [state, setState] = useState<CheckState>({ kind: 'idle' })
    const [reviewing, setReviewing] = useState(false)

    const check = async () => {
        setState({ kind: 'checking' })
        try {
            const snapshot = await readComposeSnapshot(source)
            topologyStore(projectId).update((current) =>
                recordServiceComposeCheck(current, serviceId, snapshot)
            )
            const { changed } = composeChanged(source, snapshot)
            setState({ kind: 'checked', changed })
        } catch (error) {
            setState({
                kind: 'failed',
                reason:
                    error instanceof Error
                        ? error.message
                        : 'GitHub did not answer.',
            })
        }
    }

    // A page opened long after the last check looks once, so a changed file is not silently missed.
    useEffect(() => {
        if (
            source.checkedAt !== null &&
            Date.now() - Date.parse(source.checkedAt) < CHECK_AFTER_MS
        )
            return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the source identity triggers one freshness check
        void check()
        // The source identity is the trigger; the function itself changes every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [source.appId, source.owner, source.repo, source.path, source.branch])

    const pending = source.pending

    return (
        <Panel
            title="Compose source"
            meta={pending === null ? 'In step' : 'Change to review'}
            actions={
                <Button
                    size="sm"
                    loading={state.kind === 'checking'}
                    onClick={() => {
                        void check()
                    }}
                >
                    Check for changes
                </Button>
            }
            description={`This service was imported from ${describeComposeSource(source)}.`}
        >
            <div className="space-y-3 px-4 py-4">
                {pending !== null ? (
                    <InlineAlert
                        tone="warn"
                        title="The compose file changed since it was reviewed"
                        action={
                            <Button
                                size="sm"
                                variant="primary"
                                onClick={() => {
                                    setReviewing(true)
                                }}
                            >
                                Review the change
                            </Button>
                        }
                    >
                        A release is blocked until someone checks how this
                        service’s components should follow the file. The current
                        configuration is still what runs.
                    </InlineAlert>
                ) : (
                    <p className="text-sm">
                        <StatusMark tone="live" word="In step" /> The file
                        matches the configuration a reviewer accepted.
                    </p>
                )}

                {state.kind === 'failed' ? (
                    <InlineAlert tone="warn" title="The file could not be read">
                        {state.reason} The last known state is kept.
                    </InlineAlert>
                ) : null}

                <dl className="text-muted-foreground grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[10rem_1fr]">
                    <dt>File</dt>
                    <dd className="text-foreground font-mono break-all">
                        {source.path}
                    </dd>
                    <dt>Repository</dt>
                    <dd className="text-foreground font-mono break-all">
                        {source.owner}/{source.repo}
                        {source.branch.trim() === ''
                            ? ''
                            : ` at ${source.branch.trim()}`}
                    </dd>
                    <dt>Last checked</dt>
                    <dd className="text-foreground">
                        {source.checkedAt === null ? (
                            'Never'
                        ) : (
                            <Time value={source.checkedAt} />
                        )}
                    </dd>
                    <dt>Last reviewed</dt>
                    <dd className="text-foreground">
                        {source.reviewedAt === null ? (
                            'Never'
                        ) : (
                            <Time value={source.reviewedAt} />
                        )}
                    </dd>
                </dl>

                {pending === null ? null : (
                    <ul className="space-y-1 text-sm">
                        {describeComposeDiff(pending.diff).map((line) => (
                            <li key={line} className="flex gap-2">
                                <span
                                    aria-hidden
                                    className="text-muted-foreground"
                                >
                                    •
                                </span>
                                <span>{line}</span>
                            </li>
                        ))}
                    </ul>
                )}

                <p className="text-muted-foreground text-xs">
                    The provider is read through the account recorded with the
                    service. A review records the accepted file; it never
                    deploys by itself.
                </p>
            </div>

            <ComposeReviewSheet
                open={reviewing}
                onOpenChange={setReviewing}
                source={source}
                serviceId={serviceId}
                onAccept={() => {
                    topologyStore(projectId).update((current) =>
                        acceptServiceComposeReview(current, serviceId)
                    )
                    setReviewing(false)
                    setState({ kind: 'checked', changed: false })
                }}
            />
        </Panel>
    )
}

function ComposeReviewSheet({
    open,
    onOpenChange,
    source,
    serviceId,
    onAccept,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    source: ComposeSource
    serviceId: string
    onAccept: () => void
}) {
    const pending = source.pending
    if (pending === null) return null
    const lines = describeComposeDiff(pending.diff)
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent
                title="Review the compose change"
                description={`${describeComposeSource(source)} changed. Read what moved, update the service’s components where they should follow it, then record the review.`}
                size="lg"
                footer={
                    <>
                        <Button
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            Keep reviewing
                        </Button>
                        <Button variant="primary" onClick={onAccept}>
                            I reviewed it
                        </Button>
                    </>
                }
            >
                <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                        Found{' '}
                        {pending.at === '' ? (
                            'at an unknown time'
                        ) : (
                            <Time value={pending.at} />
                        )}
                        . A release stays blocked until this is recorded.
                    </p>
                    {lines.length === 0 ? (
                        <p className="text-sm">
                            The file changed in a way that does not alter the
                            services the platform reads.
                        </p>
                    ) : (
                        lines.map((line) => (
                            <p
                                key={line}
                                className="border-border rounded-md border px-3 py-2 text-sm"
                            >
                                {line}
                            </p>
                        ))
                    )}
                    {pending.diff.changed.map((service) => (
                        <div
                            key={service.name}
                            className="border-border rounded-md border px-3 py-2"
                        >
                            <p className="font-mono text-sm">{service.name}</p>
                            <ul className="text-muted-foreground mt-1 space-y-0.5 text-xs">
                                {service.fields.map((field) => (
                                    <li key={field.field}>
                                        {field.field}:{' '}
                                        <span className="font-mono">
                                            {field.before ?? 'none'}
                                        </span>{' '}
                                        →{' '}
                                        <span className="font-mono">
                                            {field.after ?? 'none'}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                    <AppLink
                        href={`/services/${serviceId}/components`}
                        className="text-primary inline-block pt-1 text-sm font-medium hover:underline"
                    >
                        Open the components
                    </AppLink>
                    <p className="text-muted-foreground pt-2 text-xs">
                        Accepting moves the baseline to the file’s current
                        content. The service keeps its current configuration
                        until you change it in Components.
                    </p>
                </div>
            </SheetContent>
        </Sheet>
    )
}
