'use client'

import {
    Button,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonCard,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { PreviewsPreviewId } from '@/routes'

import { previewCopy } from '../../copy'
import { usePrPreviews } from '../../pr-previews/hooks'
import { previewStatusLabel, previewStatusTone } from '../../pr-previews/model'
import { useGitConnection } from '../hooks'
import {
    authKindLabel,
    capabilityLabels,
    connectionStatusLabel,
    connectionStatusTone,
    connectionUnavailableLabel,
    providerLabel,
} from '../model'

/** Full facts for one git-provider connection and the previews that use it. */
export function ConnectionDetailSheet({
    connectionId,
    onClose,
}: {
    connectionId: string
    onClose: () => void
}) {
    const query = useGitConnection(connectionId)
    const previews = usePrPreviews({
        connectionId,
        limit: 10,
        offset: 0,
    })
    const connection = query.data
    const rows = previews.data?.previews ?? []
    const title =
        connection === undefined
            ? previewCopy.connectionSheet.fallbackTitle
            : previewCopy.connectionSheet.title(connection.name)
    const unavailable =
        connection === undefined
            ? null
            : connectionUnavailableLabel(connection.status, connection.provider)

    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent
                title={title}
                description={previewCopy.connectionSheet.description}
                size="lg"
                footer={
                    <Button variant="secondary" onClick={onClose}>
                        {previewCopy.connectionSheet.close}
                    </Button>
                }
            >
                <div className="space-y-4">
                    {query.isPending ? (
                        <SkeletonCard lines={5} />
                    ) : query.isError && connection === undefined ? (
                        <ReadError
                            what={previewCopy.connectionSheet.what}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : connection === undefined ? null : (
                        <>
                            {unavailable !== null ? (
                                <InlineAlert
                                    tone={
                                        connection.status === 'error'
                                            ? 'danger'
                                            : 'warn'
                                    }
                                    title={unavailable}
                                >
                                    {connection.statusDetail ??
                                        previewCopy.connectionSheet
                                            .unverifiedHint}
                                </InlineAlert>
                            ) : null}
                            <Panel padded>
                                <KeyValueList
                                    items={[
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.name,
                                            value: connection.name,
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.provider,
                                            value: providerLabel(
                                                connection.provider
                                            ),
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.authKind,
                                            value: authKindLabel(
                                                connection.authKind
                                            ),
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.baseUrl,
                                            value: connection.baseUrl,
                                            mono: true,
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.account,
                                            value:
                                                connection.accountLogin ??
                                                connection.username,
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.status,
                                            value: (
                                                <StatusMark
                                                    tone={connectionStatusTone(
                                                        connection.status
                                                    )}
                                                    word={connectionStatusLabel(
                                                        connection.status
                                                    )}
                                                />
                                            ),
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.statusDetail,
                                            value: connection.statusDetail,
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.lastProbedAt,
                                            value:
                                                connection.lastProbedAt ===
                                                null ? null : (
                                                    <Time
                                                        value={
                                                            connection.lastProbedAt
                                                        }
                                                    />
                                                ),
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.capabilities,
                                            value: (
                                                <ul className="space-y-0.5 text-xs">
                                                    {capabilityLabels(
                                                        connection.capabilities
                                                    ).map((capability) => (
                                                        <li
                                                            key={capability.key}
                                                        >
                                                            {capability.label}
                                                            {' · '}
                                                            {capability.granted
                                                                ? previewCopy
                                                                      .connectionSheet
                                                                      .granted
                                                                : previewCopy
                                                                      .connectionSheet
                                                                      .notGranted}
                                                        </li>
                                                    ))}
                                                </ul>
                                            ),
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.webhookConfigured,
                                            value: connection.webhookConfigured
                                                ? previewCopy.common.yes
                                                : previewCopy.common.no,
                                        },
                                        {
                                            label: previewCopy.connectionSheet
                                                .labels.webhookUrl,
                                            value: connection.webhookUrl,
                                            mono: true,
                                        },
                                    ]}
                                />
                            </Panel>
                            <Panel
                                title={previewCopy.connectionSheet.recentTitle}
                                description={
                                    previewCopy.connectionSheet
                                        .recentDescription
                                }
                            >
                                {previews.isPending ? (
                                    <p className="text-muted-foreground p-4 text-sm">
                                        {previewCopy.common.loading}
                                    </p>
                                ) : previews.isError &&
                                  previews.data === undefined ? (
                                    <div className="p-4">
                                        <ReadError
                                            what={
                                                previewCopy.connectionSheet
                                                    .recentWhat
                                            }
                                            onRetry={() => {
                                                void previews.refetch()
                                            }}
                                        />
                                    </div>
                                ) : rows.length === 0 ? (
                                    <div className="p-4">
                                        <EmptyState
                                            title={
                                                previewCopy.connectionSheet
                                                    .recentEmpty
                                            }
                                        />
                                    </div>
                                ) : (
                                    <ul className="divide-border divide-y">
                                        {rows.map((row) => (
                                            <li
                                                key={row.id}
                                                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                                            >
                                                <div className="min-w-0">
                                                    <AppLink
                                                        href={PreviewsPreviewId(
                                                            {
                                                                previewId:
                                                                    row.id,
                                                            }
                                                        )}
                                                        className="text-sm font-medium hover:underline"
                                                    >
                                                        {`${row.serviceName} #${String(row.pullRequestNumber)}`}
                                                    </AppLink>
                                                    <p className="text-muted-foreground text-xs">
                                                        {row.previewName}
                                                        {' · '}
                                                        <Time
                                                            value={
                                                                row.updatedAt
                                                            }
                                                        />
                                                    </p>
                                                </div>
                                                <StatusMark
                                                    tone={previewStatusTone(
                                                        row.status
                                                    )}
                                                    word={previewStatusLabel(
                                                        row.status
                                                    )}
                                                />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </Panel>
                        </>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    )
}
