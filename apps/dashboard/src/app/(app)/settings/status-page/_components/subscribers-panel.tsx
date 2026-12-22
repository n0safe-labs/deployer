'use client'

import { useMemo, useState } from 'react'

import {
    Button,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { STATUS_PAGE_ADMIN_COPY } from '@/domains/status-page/admin-copy'
import {
    useRemoveStatusPageAdminSubscriber,
    useResendStatusPageAdminSubscriber,
    useStatusPageAdminSubscribers,
    useSuppressStatusPageAdminSubscriber,
    useUnsuppressStatusPageAdminSubscriber,
    useVerifyStatusPageAdminSubscriber,
} from '@/domains/status-page/hooks'
import {
    STATUS_ADMIN_SUBSCRIBER_CHANNELS,
    STATUS_ADMIN_SUBSCRIBER_STATUSES,
    subscriberActions,
    subscriberChannelWord,
    subscriberStatusMark,
    subscriberSuppressionDetail,
    subscriberSuppressionMark,
    type StatusAdminSubscriberChannel,
    type StatusAdminSubscriberStatus,
} from '@/domains/status-page/model'
import { rootGroup } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'

const copy = STATUS_PAGE_ADMIN_COPY

const STATUS_OPTIONS = [
    { value: 'all', label: copy.filters.allStatuses },
    ...STATUS_ADMIN_SUBSCRIBER_STATUSES.map((status) => ({
        value: status,
        label: copy.status[status],
    })),
]

const CHANNEL_OPTIONS = [
    { value: 'all', label: copy.filters.allChannels },
    ...STATUS_ADMIN_SUBSCRIBER_CHANNELS.map((channel) => ({
        value: channel,
        label: copy.channel[channel],
    })),
]

/**
 * Settings → Status page → Subscribers (H10 F3).
 *
 * The panel reads the root from the same tree store the page uses (the page
 * mounts this component without props), then lists the server's masked
 * subscribers with filters and lifecycle controls. Every visible string lives
 * in `admin-copy.ts`; the server owns masking, redaction, tenancy and SMTP
 * delivery truth, and refusals are shown verbatim.
 */
export function SubscribersPanel() {
    const { state, ready, isError, refetch } = useTree()
    const root = useMemo(
        () => (ready ? rootGroup(state) : undefined),
        [ready, state]
    )
    const rootId = root?.id

    const [queryText, setQueryText] = useState('')
    const [status, setStatus] = useState<StatusAdminSubscriberStatus | 'all'>(
        'all'
    )
    const [channel, setChannel] = useState<
        StatusAdminSubscriberChannel | 'all'
    >('all')

    const query = useStatusPageAdminSubscribers(rootId, {
        query: queryText,
        status,
        channel,
    })
    const verify = useVerifyStatusPageAdminSubscriber()
    const remove = useRemoveStatusPageAdminSubscriber()
    const resend = useResendStatusPageAdminSubscriber()
    const suppress = useSuppressStatusPageAdminSubscriber()
    const unsuppress = useUnsuppressStatusPageAdminSubscriber()
    const mutationError =
        verify.error ??
        remove.error ??
        resend.error ??
        suppress.error ??
        unsuppress.error
    const pending =
        verify.isPending ||
        remove.isPending ||
        resend.isPending ||
        suppress.isPending ||
        unsuppress.isPending

    const rows = query.data?.items ?? []
    return (
        <Panel
            title={copy.panelTitle}
            description={copy.panelDescription}
            meta={
                query.data === undefined
                    ? undefined
                    : copy.panelMeta(query.data.total)
            }
        >
            {rootId === undefined ? (
                isError ? (
                    <div className="px-4 py-6">
                        <ReadError
                            what={copy.treeErrorWhat}
                            onRetry={() => {
                                void refetch()
                            }}
                        />
                    </div>
                ) : (
                    <p className="text-muted-foreground px-4 py-6 text-sm">
                        {copy.rootLoading}
                    </p>
                )
            ) : (
                <>
                    <div className="grid gap-3 px-4 py-4 sm:grid-cols-3">
                        <Field label={copy.filters.queryLabel}>
                            <TextInput
                                value={queryText}
                                placeholder={copy.filters.queryPlaceholder}
                                onChange={(event) => {
                                    setQueryText(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label={copy.filters.statusLabel}>
                            <Select
                                value={status}
                                onValueChange={(value) => {
                                    setStatus(
                                        value as
                                            StatusAdminSubscriberStatus | 'all'
                                    )
                                }}
                                options={STATUS_OPTIONS}
                            />
                        </Field>
                        <Field label={copy.filters.channelLabel}>
                            <Select
                                value={channel}
                                onValueChange={(value) => {
                                    setChannel(
                                        value as
                                            StatusAdminSubscriberChannel | 'all'
                                    )
                                }}
                                options={CHANNEL_OPTIONS}
                            />
                        </Field>
                    </div>

                    {mutationError !== null ? (
                        <div className="px-4 pb-4">
                            <InlineAlert tone="danger" title={copy.errorTitle}>
                                {errorMessage(mutationError)}
                            </InlineAlert>
                        </div>
                    ) : null}

                    {query.isPending ? (
                        <p className="text-muted-foreground px-4 py-6 text-sm">
                            {copy.loading}
                        </p>
                    ) : query.isError && query.data === undefined ? (
                        <div className="px-4 py-6">
                            <ReadError
                                what={copy.readErrorWhat}
                                onRetry={() => {
                                    void query.refetch()
                                }}
                            />
                        </div>
                    ) : rows.length === 0 ? (
                        <EmptyState
                            title={copy.emptyTitle}
                            hint={copy.emptyHint}
                        />
                    ) : (
                        <ul className="divide-border divide-y">
                            {rows.map((row) => {
                                const actions = subscriberActions(row)
                                const statusMark = subscriberStatusMark(
                                    row.status
                                )
                                const suppressionMark =
                                    subscriberSuppressionMark(
                                        row.suppression.suppressed
                                    )
                                const suppressionDetail =
                                    subscriberSuppressionDetail(row)
                                const target = {
                                    rootId,
                                    subscriberId: row.id,
                                }
                                return (
                                    <li
                                        key={row.id}
                                        className="space-y-3 px-4 py-4"
                                    >
                                        <div className="flex flex-wrap items-start justify-between gap-3">
                                            <div className="min-w-0 space-y-1">
                                                <p className="font-mono text-sm break-all">
                                                    {row.maskedAddress}
                                                </p>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-muted-foreground text-xs">
                                                        {subscriberChannelWord(
                                                            row.channel
                                                        )}
                                                    </span>
                                                    <StatusMark
                                                        word={statusMark.word}
                                                        tone={statusMark.tone}
                                                    />
                                                    <StatusMark
                                                        word={
                                                            suppressionMark.word
                                                        }
                                                        tone={
                                                            suppressionMark.tone
                                                        }
                                                    />
                                                </div>
                                                {suppressionDetail ===
                                                null ? null : (
                                                    <p className="text-muted-foreground text-xs">
                                                        {suppressionDetail}
                                                    </p>
                                                )}
                                            </div>
                                            <div className="flex flex-wrap gap-2">
                                                {actions.canVerify ? (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        loading={
                                                            verify.isPending
                                                        }
                                                        disabled={pending}
                                                        onClick={() => {
                                                            verify.mutate(
                                                                target
                                                            )
                                                        }}
                                                    >
                                                        {copy.actions.verify}
                                                    </Button>
                                                ) : null}
                                                {actions.canResend ? (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        loading={
                                                            resend.isPending
                                                        }
                                                        disabled={pending}
                                                        onClick={() => {
                                                            resend.mutate(
                                                                target
                                                            )
                                                        }}
                                                    >
                                                        {copy.actions.resend}
                                                    </Button>
                                                ) : null}
                                                {actions.canSuppress ? (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        loading={
                                                            suppress.isPending
                                                        }
                                                        disabled={pending}
                                                        onClick={() => {
                                                            suppress.mutate(
                                                                target
                                                            )
                                                        }}
                                                    >
                                                        {copy.actions.suppress}
                                                    </Button>
                                                ) : (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        loading={
                                                            unsuppress.isPending
                                                        }
                                                        disabled={pending}
                                                        onClick={() => {
                                                            unsuppress.mutate(
                                                                target
                                                            )
                                                        }}
                                                    >
                                                        {
                                                            copy.actions
                                                                .unsuppress
                                                        }
                                                    </Button>
                                                )}
                                                {actions.canRemove ? (
                                                    <Button
                                                        size="sm"
                                                        variant="danger"
                                                        loading={
                                                            remove.isPending
                                                        }
                                                        disabled={pending}
                                                        onClick={() => {
                                                            remove.mutate(
                                                                target
                                                            )
                                                        }}
                                                    >
                                                        {copy.actions.remove}
                                                    </Button>
                                                ) : null}
                                            </div>
                                        </div>
                                        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
                                            <span>
                                                {copy.createdAtLabel}{' '}
                                                <Time value={row.createdAt} />
                                            </span>
                                            {row.confirmedAt === null ? null : (
                                                <span>
                                                    {copy.confirmedAtLabel}{' '}
                                                    <Time
                                                        value={row.confirmedAt}
                                                    />
                                                </span>
                                            )}
                                            {row.unsubscribedAt ===
                                            null ? null : (
                                                <span>
                                                    {copy.unsubscribedAtLabel}{' '}
                                                    <Time
                                                        value={
                                                            row.unsubscribedAt
                                                        }
                                                    />
                                                </span>
                                            )}
                                            {row.confirmExpiresAt ===
                                            null ? null : (
                                                <span>
                                                    {copy.expiresAtLabel}{' '}
                                                    <Time
                                                        value={
                                                            row.confirmExpiresAt
                                                        }
                                                    />
                                                </span>
                                            )}
                                            <span>
                                                {copy.hashLabel}{' '}
                                                <span className="font-mono">
                                                    {row.addressHash.slice(
                                                        0,
                                                        12
                                                    )}
                                                </span>
                                            </span>
                                        </div>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                    <p className="text-muted-foreground border-border border-t px-4 py-3 text-xs">
                        {copy.rowNote}
                    </p>
                </>
            )}
        </Panel>
    )
}
