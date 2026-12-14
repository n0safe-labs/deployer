'use client'

import { useState } from 'react'

import type { ReleaseDetail } from '@deployer/bff-contracts'
import {
    Button,
    errorMessage,
    Field,
    InlineAlert,
    MonoId,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonCard,
    Textarea,
} from '@deployer/ui/dashboard'

import { useRedeployPlan, useRedeployRelease } from '@/domains/releases/hooks'
import { ReleasesReleaseId } from '@/routes'
import { usePush } from '@/routes/hooks'

/** One labelled half of the plan: what the redeploy keeps, or what it runs again. */
function PlanList({
    title,
    items,
    empty,
}: {
    title: string
    items: readonly string[]
    empty: string
}) {
    return (
        <section className="space-y-2">
            <h3 className="text-sm font-medium">{title}</h3>
            {items.length === 0 ? (
                <p className="text-muted-foreground text-sm">{empty}</p>
            ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                    {items.map((item, index) => (
                        <li key={`${title}-${String(index)}`}>{item}</li>
                    ))}
                </ul>
            )}
        </section>
    )
}

/**
 * Redeploy from the recorded source: the pinned commit (or the stored
 * upload) this deployment ran, not the branch head and not its sealed
 * build. The plan says what is reused and what is rebuilt — or why the
 * runtime refuses, in which case there is no action to take here.
 */
export function RedeploySourceSheet({
    release,
    open,
    onOpenChange,
}: {
    release: ReleaseDetail
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const pushRelease = usePush(ReleasesReleaseId)
    const openRelease = (releaseId: string) => {
        pushRelease({ releaseId })
    }
    const plan = useRedeployPlan(release.id, open)
    const [reason, setReason] = useState('')
    const redeploy = useRedeployRelease({
        onStarted: (startedId) => {
            onOpenChange(false)
            openRelease(startedId)
        },
    })

    const data = plan.data
    const blocked = data?.blocked ?? null
    const cannotConfirm =
        blocked !== null || data === undefined || redeploy.pending

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                // A redeploy already queued navigates on success; closing
                // mid-request would strand that navigation in a closed sheet.
                if (!next && redeploy.pending) return
                if (!next) setReason('')
                onOpenChange(next)
            }}
        >
            <SheetContent
                title="Redeploy from source"
                description="Starts a new deployment from this deployment's recorded source. The saved service configuration is reused as it stands today."
                size="lg"
                onSubmit={(event) => {
                    event.preventDefault()
                    if (cannotConfirm) return
                    redeploy.mutate({
                        id: release.id,
                        ...(reason.trim() === ''
                            ? {}
                            : { reason: reason.trim() }),
                    })
                }}
                footer={
                    <>
                        <Button
                            disabled={redeploy.pending}
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            loading={redeploy.pending}
                            disabled={cannotConfirm}
                        >
                            Redeploy from source
                        </Button>
                    </>
                }
            >
                <div className="space-y-6">
                    {plan.isError ? (
                        <ReadError
                            what="the redeploy plan"
                            onRetry={() => void plan.refetch()}
                        />
                    ) : data === undefined ? (
                        <SkeletonCard lines={6} />
                    ) : blocked !== null ? (
                        <InlineAlert
                            tone="warn"
                            title="Cannot redeploy from source"
                        >
                            {blocked.reason}
                        </InlineAlert>
                    ) : (
                        <>
                            {data.commit === null ? (
                                <p className="text-muted-foreground text-sm">
                                    The stored upload is reused; no commit
                                    applies.
                                </p>
                            ) : (
                                <div className="space-y-1 text-sm">
                                    <p>
                                        <span className="font-medium">
                                            Source commit:
                                        </span>{' '}
                                        {data.commit.url === null ? (
                                            <MonoId
                                                value={data.commit.sha}
                                                short={7}
                                            />
                                        ) : (
                                            <a
                                                href={data.commit.url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="underline underline-offset-2"
                                            >
                                                <MonoId
                                                    value={data.commit.sha}
                                                    short={7}
                                                />
                                            </a>
                                        )}
                                    </p>
                                    <p>
                                        {data.commit.authorKnown &&
                                        data.commit.authorName !== null
                                            ? data.commit.authorName
                                            : 'Author not recorded'}
                                    </p>
                                    <p className="text-muted-foreground">
                                        {data.commit.reason}
                                    </p>
                                </div>
                            )}
                            <PlanList
                                title="Reused"
                                items={data.reused}
                                empty="Nothing is listed as reused."
                            />
                            <PlanList
                                title="Rebuilt"
                                items={data.rebuilt}
                                empty="Nothing is listed as rebuilt."
                            />
                        </>
                    )}

                    {redeploy.error !== null ? (
                        <InlineAlert tone="danger" title="Redeploy failed">
                            {errorMessage(redeploy.error)}
                        </InlineAlert>
                    ) : null}

                    <Field
                        label="Reason"
                        optional
                        hint="Stored with the redeploy, so the record says why."
                    >
                        <Textarea
                            rows={3}
                            maxLength={500}
                            value={reason}
                            onChange={(event) => {
                                setReason(event.target.value)
                            }}
                        />
                    </Field>
                </div>
            </SheetContent>
        </Sheet>
    )
}
