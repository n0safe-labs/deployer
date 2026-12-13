'use client'

import { useQueryClient } from '@tanstack/react-query'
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

import { bestDetection } from '@/domains/source/models/detect'
import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceIdComponents } from '@/routes'
import { orpc, orpcClient } from '@/lib/orpc'

import { composeServicesFromDetection } from '../compose/compose'
import {
    describeComposeDiff,
    describeComposeSource,
    snapshotOfCompose,
    type ComposeSnapshot,
    type ComposeSource,
} from '../compose/compose-source'
import {
    applyServiceComposeReview,
    planServiceComposeReview,
} from '../compose/compose-review-hooks'
import {
    composeSourceFromServer,
    type ServerComposeReviewView,
} from '../compose/compose-review-server'
import { setServiceComposeSource } from '../core/state'
import { topologyStore } from '../core/store'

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
 * The compose source of a service, and the gate. The server owns the review row
 * now: a check is a `plan`, an accept is an `apply`, and the local cache follows
 * the server's answer. A release is blocked by the queue gate even if this panel
 * is never opened.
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
    const [server, setServer] = useState<ServerComposeReviewView | null>(null)
    const [checkedSnapshot, setCheckedSnapshot] =
        useState<ComposeSnapshot | null>(null)
    const queryClient = useQueryClient()

    const adopt = (view: ServerComposeReviewView) => {
        setServer(view)
        const next = composeSourceFromServer(view, source)
        if (next !== null) {
            topologyStore(projectId).update((current) =>
                setServiceComposeSource(current, serviceId, next)
            )
        }
    }

    /** Keep the page/sheet's server-status query in step with a plan or apply. */
    const refreshGate = () => {
        void queryClient.invalidateQueries({
            queryKey: orpc.services.composeReview.get.queryOptions({
                input: { params: { serviceId } },
            }).queryKey,
        })
    }

    const check = async (): Promise<{
        view: ServerComposeReviewView
        snapshot: ComposeSnapshot
    } | null> => {
        setState({ kind: 'checking' })
        try {
            const snapshot = await readComposeSnapshot(source)
            setCheckedSnapshot(snapshot)
            const view = await planServiceComposeReview(
                serviceId,
                source,
                snapshot
            )
            adopt(view)
            refreshGate()
            setState({ kind: 'checked', changed: view.status !== 'reviewed' })
            return { view, snapshot }
        } catch (error) {
            setState({
                kind: 'failed',
                reason:
                    error instanceof Error
                        ? error.message
                        : 'The compose review could not be read.',
            })
            return null
        }
    }

    // The server row may have moved since this tab cached it (another reviewer,
    // another browser). Read it once when the panel opens.
    useEffect(() => {
        let cancelled = false
        void orpcClient.services.composeReview
            .get({ params: { serviceId } })
            .then((view) => {
                if (!cancelled) adopt(view)
            })
            .catch(() => {
                // The local cache stays; a check below is the write path.
            })
        return () => {
            cancelled = true
        }
        // The service id is the trigger; `adopt` closes over the current source.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serviceId])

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

    const pending = server?.pending ?? source.pending

    const accept = async () => {
        const result = await check()
        const view = result?.view ?? server
        if (view === null) {
            setReviewing(false)
            return
        }
        const snapshot =
            view.pending?.snapshot ??
            result?.snapshot ??
            checkedSnapshot ??
            view.baselineSnapshot ??
            source.pending?.snapshot ??
            source.snapshot
        setState({ kind: 'checking' })
        try {
            const applied = await applyServiceComposeReview(
                serviceId,
                source,
                snapshot,
                view
            )
            adopt(applied)
            refreshGate()
            setReviewing(false)
            setState({ kind: 'checked', changed: false })
        } catch (error) {
            setReviewing(false)
            setState({
                kind: 'failed',
                reason:
                    error instanceof Error
                        ? error.message
                        : 'The compose review could not be recorded.',
            })
        }
    }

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
                ) : server?.status === 'missing' ? (
                    <InlineAlert
                        tone="warn"
                        title="This compose service has no reviewed baseline yet"
                        action={
                            <Button
                                size="sm"
                                variant="primary"
                                loading={state.kind === 'checking'}
                                onClick={() => {
                                    void accept()
                                }}
                            >
                                Review the file
                            </Button>
                        }
                    >
                        Deployments are blocked until the server records the
                        file a reviewer accepted. Reviewing reads the file and
                        records the current content as the baseline; it does not
                        change the service.
                    </InlineAlert>
                ) : (
                    <p className="text-sm">
                        <StatusMark tone="live" word="In step" /> The file
                        matches the configuration a reviewer accepted.
                    </p>
                )}

                {state.kind === 'failed' ? (
                    <InlineAlert
                        tone="warn"
                        title="The review could not be read"
                    >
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
                    deploys by itself. The deployment queue enforces it.
                </p>
            </div>

            <ComposeReviewSheet
                open={reviewing}
                onOpenChange={setReviewing}
                source={source}
                serviceId={serviceId}
                onAccept={() => {
                    void accept()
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
                        href={ServicesServiceIdComponents({
                            serviceId,
                        })}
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
