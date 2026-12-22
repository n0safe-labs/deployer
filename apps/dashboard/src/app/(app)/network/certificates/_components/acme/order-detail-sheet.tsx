'use client'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    ReadError,
    Sheet,
    SheetContent,
    Skeleton,
    StatusMark,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { copy } from '@/domains/certificates/copy'
import {
    useAcmeHttp01Attempts,
    useAcmeHttp01Order,
    useResumeAcmeHttp01Order,
    useRetryAcmeHttp01Order,
} from '@/domains/certificates/hooks'
import {
    acmeHttp01AttemptSummary,
    safeAcmeHttp01Text,
} from '@/domains/certificates/models/acme-http01'
import {
    acmeHttp01AttemptRows,
    acmeHttp01OrderRow,
} from '@/domains/certificates/models/acme-http01-orders'
import { useNow } from '@/lib/state/use-now'

export function AcmeHttp01OrderDetailSheet({
    orderId,
    onClose,
    onCancel,
}: {
    orderId: string
    onClose: () => void
    onCancel: (orderId: string, hostname: string) => void
}) {
    const orderQuery = useAcmeHttp01Order(orderId)
    const attemptsQuery = useAcmeHttp01Attempts(orderId)
    const resume = useResumeAcmeHttp01Order()
    const retry = useRetryAcmeHttp01Order()
    const canManage = useCan('edge:manage')
    const now = useNow()

    const order = orderQuery.order
    const row = order === null ? null : acmeHttp01OrderRow(order, now)
    const attemptRows = acmeHttp01AttemptRows(attemptsQuery.attempts)
    const summary = acmeHttp01AttemptSummary(attemptsQuery.attempts)
    const actionError = resume.error ?? retry.error
    const refusalDetail =
        order === null
            ? null
            : safeAcmeHttp01Text(order.refusalDetail ?? order.error, 500)
    const cancelHostname = row?.hostname ?? orderId

    const footer = (
        <>
            <Button onClick={onClose}>{copy.acmeHttp01.detail.close}</Button>
            {canManage && row !== null && row.canResume ? (
                <Button
                    loading={resume.pending}
                    onClick={() => {
                        // bffAcmeHttp01ResumeContract currently inherits create()'s
                        // required order body; the handler uses params only.
                        resume.mutate({
                            params: { id: orderId },
                        } as unknown as Parameters<typeof resume.mutate>[0])
                    }}
                >
                    {copy.acmeHttp01.detail.resume}
                </Button>
            ) : null}
            {canManage && row !== null && row.canRetry ? (
                <Button
                    loading={retry.pending}
                    onClick={() => {
                        retry.mutate({ params: { id: orderId } })
                    }}
                >
                    {copy.acmeHttp01.detail.retry}
                </Button>
            ) : null}
            {canManage && row !== null && row.canCancel ? (
                <Button
                    variant="danger"
                    onClick={() => {
                        onCancel(orderId, cancelHostname)
                    }}
                >
                    {copy.acmeHttp01.detail.cancel}
                </Button>
            ) : null}
        </>
    )

    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent
                title={order?.hostname ?? copy.acmeHttp01.detail.title}
                description={copy.acmeHttp01.detail.description}
                size="xl"
                footer={footer}
            >
                <div className="space-y-5">
                    {orderQuery.isPending ? (
                        <div className="space-y-3">
                            <Skeleton className="h-5 w-48" />
                            <Skeleton className="h-4 w-full" />
                            <Skeleton className="h-4 w-2/3" />
                        </div>
                    ) : null}
                    {orderQuery.denied ? (
                        <InlineAlert title={copy.acmeHttp01.detail.deniedTitle}>
                            {copy.acmeHttp01.detail.deniedMessage}
                        </InlineAlert>
                    ) : null}
                    {orderQuery.stale ? (
                        <InlineAlert
                            tone="warn"
                            title={copy.acmeHttp01.detail.staleTitle}
                            action={
                                <Button size="sm" onClick={orderQuery.refetch}>
                                    {copy.common.tryAgain}
                                </Button>
                            }
                        >
                            {copy.acmeHttp01.detail.staleMessage}
                        </InlineAlert>
                    ) : null}
                    {orderQuery.failed && !orderQuery.denied ? (
                        <ReadError
                            what={copy.acmeHttp01.detail.loadErrorWhat}
                            onRetry={orderQuery.refetch}
                        />
                    ) : null}
                    {actionError ? (
                        <InlineAlert
                            tone="danger"
                            title={copy.acmeHttp01.detail.actionFailedTitle}
                        >
                            {errorMessage(actionError)}
                        </InlineAlert>
                    ) : null}

                    {order !== null && row !== null ? (
                        <>
                            <KeyValueList
                                items={[
                                    {
                                        label: copy.acmeHttp01.detail.orderId,
                                        value: order.id,
                                        mono: true,
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.hostname,
                                        value: order.hostname,
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.domains,
                                        value: order.domains.join(', '),
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.owner,
                                        value: row.ownerLabel,
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.account,
                                        value: order.accountId,
                                        mono: true,
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.status,
                                        value: (
                                            <StatusMark
                                                tone={row.statusTone}
                                                word={row.statusWord}
                                            />
                                        ),
                                    },
                                    {
                                        label: copy.acmeHttp01.detail
                                            .checkpoint,
                                        value: (
                                            <span className="flex min-w-0 flex-col gap-0.5">
                                                <span>
                                                    {row.checkpointWord}
                                                </span>
                                                <span className="text-muted-foreground font-mono text-xs">
                                                    {order.checkpoint}
                                                </span>
                                            </span>
                                        ),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing.expires,
                                        value: (
                                            <span className="flex flex-col gap-0.5">
                                                <StatusMark
                                                    tone={row.expiry.tone}
                                                    word={row.expiry.word}
                                                />
                                                {row.expiry.expiresAt ===
                                                null ? null : (
                                                    <Time
                                                        value={
                                                            row.expiry.expiresAt
                                                        }
                                                    />
                                                )}
                                            </span>
                                        ),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing.backoff,
                                        value: (
                                            <span className="flex flex-col gap-0.5">
                                                <StatusMark
                                                    tone={
                                                        row.timing.backoff.tone
                                                    }
                                                    word={
                                                        row.timing.backoff.word
                                                    }
                                                />
                                                <span className="text-muted-foreground text-xs">
                                                    {row.timing.backoff.detail}
                                                </span>
                                            </span>
                                        ),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing.nextPoll,
                                        value:
                                            row.timing.nextPollAt === null ? (
                                                copy.acmeHttp01.timing
                                                    .notReported
                                            ) : (
                                                <Time
                                                    value={
                                                        row.timing.nextPollAt
                                                    }
                                                />
                                            ),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing
                                            .lastPolled,
                                        value:
                                            row.timing.lastPolledAt === null ? (
                                                copy.acmeHttp01.timing
                                                    .notReported
                                            ) : (
                                                <Time
                                                    value={
                                                        row.timing.lastPolledAt
                                                    }
                                                />
                                            ),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing
                                            .attemptCount,
                                        value: String(row.run.attemptCount),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing.retries,
                                        value: String(row.run.retries),
                                    },
                                    {
                                        label: copy.acmeHttp01.timing
                                            .rateLimitRetries,
                                        value: String(row.run.rateLimitRetries),
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.startedAt,
                                        value: <Time value={order.startedAt} />,
                                    },
                                    {
                                        label: copy.acmeHttp01.detail.updatedAt,
                                        value: <Time value={order.updatedAt} />,
                                    },
                                    {
                                        label: copy.acmeHttp01.detail
                                            .completedAt,
                                        value:
                                            order.completedAt === null ? (
                                                copy.acmeHttp01.timing
                                                    .notReported
                                            ) : (
                                                <Time
                                                    value={order.completedAt}
                                                />
                                            ),
                                    },
                                ]}
                            />

                            <section className="border-border bg-card space-y-3 rounded-lg border p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="font-display text-lg font-semibold">
                                        {copy.acmeHttp01.challenge.title}
                                    </h3>
                                    <StatusMark
                                        tone={row.challenge.tone}
                                        word={row.challenge.word}
                                    />
                                </div>
                                <p className="text-muted-foreground text-sm">
                                    {row.challenge.detail}
                                </p>
                                <KeyValueList
                                    items={[
                                        {
                                            label: copy.acmeHttp01.challenge
                                                .tokenLabel,
                                            value:
                                                row.challenge.token === null ? (
                                                    <span className="text-muted-foreground">
                                                        {
                                                            copy.acmeHttp01
                                                                .challenge
                                                                .tokenNotReported
                                                        }
                                                    </span>
                                                ) : (
                                                    <code className="font-mono text-xs break-all">
                                                        {row.challenge.token}
                                                    </code>
                                                ),
                                        },
                                        {
                                            label: copy.acmeHttp01.challenge
                                                .pathLabel,
                                            value:
                                                row.challenge.path === null ? (
                                                    <span className="text-muted-foreground">
                                                        {
                                                            copy.acmeHttp01
                                                                .challenge
                                                                .pathNotReported
                                                        }
                                                    </span>
                                                ) : (
                                                    <code className="font-mono text-xs break-all">
                                                        {row.challenge.path}
                                                    </code>
                                                ),
                                        },
                                        {
                                            label: copy.acmeHttp01.challenge
                                                .expiryLabel,
                                            value: (
                                                <span className="flex flex-col gap-0.5">
                                                    <span>
                                                        {
                                                            row.challenge.expiry
                                                                .word
                                                        }
                                                    </span>
                                                    <span className="text-muted-foreground text-xs">
                                                        {
                                                            row.challenge.expiry
                                                                .sourceLabel
                                                        }
                                                    </span>
                                                    {row.challenge.expiry
                                                        .expiresAt ===
                                                    null ? null : (
                                                        <Time
                                                            value={
                                                                row.challenge
                                                                    .expiry
                                                                    .expiresAt
                                                            }
                                                        />
                                                    )}
                                                </span>
                                            ),
                                        },
                                        {
                                            label: copy.acmeHttp01.challenge
                                                .readyAt,
                                            value:
                                                row.challenge.readyAt ===
                                                null ? (
                                                    copy.acmeHttp01.timing
                                                        .notReported
                                                ) : (
                                                    <Time
                                                        value={
                                                            row.challenge
                                                                .readyAt
                                                        }
                                                    />
                                                ),
                                        },
                                        {
                                            label: copy.acmeHttp01.challenge
                                                .respondedAt,
                                            value:
                                                row.challenge.respondedAt ===
                                                null ? (
                                                    copy.acmeHttp01.timing
                                                        .notReported
                                                ) : (
                                                    <Time
                                                        value={
                                                            row.challenge
                                                                .respondedAt
                                                        }
                                                    />
                                                ),
                                        },
                                    ]}
                                />
                                <p className="text-muted-foreground text-xs">
                                    {copy.acmeHttp01.challenge.safeNote}
                                </p>
                            </section>

                            {row.refusal === null ? null : (
                                <InlineAlert
                                    tone="danger"
                                    title={row.refusal.word}
                                >
                                    <div className="space-y-3">
                                        <p>{row.refusal.hint}</p>
                                        <KeyValueList
                                            items={[
                                                {
                                                    label: copy.acmeHttp01
                                                        .refusal.codeLabel,
                                                    value:
                                                        row.refusal.code ??
                                                        copy.common.placeholder,
                                                    mono: true,
                                                },
                                                {
                                                    label: copy.acmeHttp01
                                                        .refusal
                                                        .dependencyLabel,
                                                    value:
                                                        row.refusal
                                                            .dependency ??
                                                        copy.common.placeholder,
                                                },
                                                {
                                                    label: copy.acmeHttp01
                                                        .refusal.detailLabel,
                                                    value:
                                                        refusalDetail ??
                                                        copy.common.placeholder,
                                                },
                                                {
                                                    label: copy.acmeHttp01
                                                        .refusal
                                                        .manualPathLabel,
                                                    value:
                                                        row.refusal
                                                            .manualPath ??
                                                        copy.acmeHttp01.refusal
                                                            .noManualPath,
                                                },
                                            ]}
                                        />
                                    </div>
                                </InlineAlert>
                            )}

                            <section className="border-border bg-card space-y-3 rounded-lg border p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="font-display text-lg font-semibold">
                                        {copy.acmeHttp01.certificate.title}
                                    </h3>
                                    {row.certificate.present &&
                                    row.certificate.daysLeft !== null ? (
                                        <StatusMark
                                            tone={row.certificate.expiryTone}
                                            word={row.certificate.expiryWord}
                                        />
                                    ) : null}
                                </div>
                                {row.certificate.present ? (
                                    <KeyValueList
                                        items={[
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.subject,
                                                value:
                                                    row.certificate.subject ??
                                                    copy.common.placeholder,
                                            },
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.issuer,
                                                value:
                                                    row.certificate.issuer ??
                                                    copy.common.placeholder,
                                            },
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.serial,
                                                value:
                                                    row.certificate.serial ??
                                                    copy.common.placeholder,
                                                mono: true,
                                            },
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.fingerprint,
                                                value: (
                                                    <span className="font-mono text-xs">
                                                        {row.certificate
                                                            .shortFingerprint ??
                                                            copy.common
                                                                .placeholder}
                                                    </span>
                                                ),
                                            },
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.validFrom,
                                                value:
                                                    row.certificate
                                                        .notBefore === null ? (
                                                        copy.common.placeholder
                                                    ) : (
                                                        <Time
                                                            value={
                                                                row.certificate
                                                                    .notBefore
                                                            }
                                                        />
                                                    ),
                                            },
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.validUntil,
                                                value:
                                                    row.certificate.notAfter ===
                                                    null ? (
                                                        copy.common.placeholder
                                                    ) : (
                                                        <Time
                                                            value={
                                                                row.certificate
                                                                    .notAfter
                                                            }
                                                        />
                                                    ),
                                            },
                                            {
                                                label: copy.acmeHttp01
                                                    .certificate.sans,
                                                value:
                                                    row.certificate.sans
                                                        .length === 0
                                                        ? copy.common
                                                              .placeholder
                                                        : row.certificate.sans.join(
                                                              ', '
                                                          ),
                                            },
                                        ]}
                                    />
                                ) : (
                                    <p className="text-muted-foreground text-sm">
                                        {copy.acmeHttp01.certificate.notIssued}
                                    </p>
                                )}
                            </section>

                            <section className="space-y-3">
                                <div className="flex flex-wrap items-end justify-between gap-2">
                                    <div>
                                        <h3 className="font-display text-xl font-semibold">
                                            {copy.acmeHttp01.catalog.title}
                                        </h3>
                                        <p className="text-muted-foreground text-sm">
                                            {
                                                copy.acmeHttp01.catalog
                                                    .description
                                            }
                                        </p>
                                    </div>
                                    {attemptsQuery.loaded ? (
                                        <span className="text-muted-foreground text-sm">
                                            {copy.acmeHttp01.catalog.summary(
                                                summary.total,
                                                summary.refusals,
                                                summary.rateLimited
                                            )}
                                        </span>
                                    ) : null}
                                </div>
                                {attemptsQuery.stale ? (
                                    <InlineAlert
                                        tone="warn"
                                        title={copy.reads.staleTitle}
                                        action={
                                            <Button
                                                size="sm"
                                                onClick={attemptsQuery.refetch}
                                            >
                                                {copy.common.tryAgain}
                                            </Button>
                                        }
                                    >
                                        {copy.reads.staleMessage}
                                    </InlineAlert>
                                ) : null}
                                <DataTable
                                    caption={copy.acmeHttp01.catalog.caption}
                                    rows={attemptRows}
                                    getRowId={(attempt) => attempt.id}
                                    maxHeight="none"
                                    minWidth={960}
                                    loading={attemptsQuery.isPending}
                                    error={
                                        attemptsQuery.denied ? (
                                            <InlineAlert
                                                title={
                                                    copy.acmeHttp01.catalog
                                                        .deniedTitle
                                                }
                                            >
                                                {
                                                    copy.acmeHttp01.catalog
                                                        .deniedMessage
                                                }
                                            </InlineAlert>
                                        ) : attemptsQuery.failed ? (
                                            <ReadError
                                                what={
                                                    copy.acmeHttp01.detail
                                                        .attemptsLoadErrorWhat
                                                }
                                                onRetry={attemptsQuery.refetch}
                                            />
                                        ) : undefined
                                    }
                                    empty={
                                        <EmptyState
                                            title={
                                                copy.acmeHttp01.catalog
                                                    .emptyTitle
                                            }
                                            hint={
                                                copy.acmeHttp01.catalog
                                                    .emptyHint
                                            }
                                        />
                                    }
                                    columns={[
                                        {
                                            id: 'number',
                                            header: copy.acmeHttp01.catalog
                                                .columns.number,
                                            align: 'end',
                                            width: '4rem',
                                            cell: (attempt) =>
                                                attempt.attemptNumber,
                                        },
                                        {
                                            id: 'kind',
                                            header: copy.acmeHttp01.catalog
                                                .columns.kind,
                                            cell: (attempt) => (
                                                <StatusMark
                                                    tone={attempt.kindTone}
                                                    word={attempt.kindWord}
                                                />
                                            ),
                                        },
                                        {
                                            id: 'step',
                                            header: copy.acmeHttp01.catalog
                                                .columns.step,
                                            hideBelow: 'sm',
                                            cell: (attempt) => (
                                                <span className="font-mono text-xs">
                                                    {attempt.step}
                                                </span>
                                            ),
                                        },
                                        {
                                            id: 'orderStatus',
                                            header: copy.acmeHttp01.catalog
                                                .columns.orderStatus,
                                            hideBelow: 'md',
                                            cell: (attempt) =>
                                                attempt.orderStatusWord ===
                                                    null ||
                                                attempt.orderStatusTone ===
                                                    null ? (
                                                    <span className="text-muted-foreground">
                                                        {
                                                            copy.common
                                                                .placeholder
                                                        }
                                                    </span>
                                                ) : (
                                                    <StatusMark
                                                        tone={
                                                            attempt.orderStatusTone
                                                        }
                                                        word={
                                                            attempt.orderStatusWord
                                                        }
                                                    />
                                                ),
                                        },
                                        {
                                            id: 'refusal',
                                            header: copy.acmeHttp01.catalog
                                                .columns.refusal,
                                            hideBelow: 'sm',
                                            cell: (attempt) => {
                                                const refusal = attempt.refusal
                                                if (refusal === null) {
                                                    return (
                                                        <span className="text-muted-foreground">
                                                            {
                                                                copy.common
                                                                    .placeholder
                                                            }
                                                        </span>
                                                    )
                                                }
                                                return (
                                                    <span className="flex min-w-0 max-w-64 flex-col gap-0.5">
                                                        <StatusMark
                                                            tone={refusal.tone}
                                                            word={refusal.word}
                                                        />
                                                        {refusal.code ===
                                                        null ? null : (
                                                            <span className="font-mono text-xs">
                                                                {refusal.code}
                                                            </span>
                                                        )}
                                                        {refusal.dependency ===
                                                        null ? null : (
                                                            <span className="text-muted-foreground text-xs">
                                                                {copy.acmeHttp01.catalog.refusalDependency(
                                                                    refusal.dependency
                                                                )}
                                                            </span>
                                                        )}
                                                        {attempt.manualPath ===
                                                        null ? null : (
                                                            <span className="text-muted-foreground text-xs">
                                                                {copy.acmeHttp01.catalog.manualPath(
                                                                    attempt.manualPath
                                                                )}
                                                            </span>
                                                        )}
                                                    </span>
                                                )
                                            },
                                        },
                                        {
                                            id: 'detail',
                                            header: copy.acmeHttp01.catalog
                                                .columns.detail,
                                            hideBelow: 'md',
                                            cell: (attempt) => (
                                                <span className="block max-w-64 text-sm break-words">
                                                    {attempt.refusalDetail ??
                                                        copy.common.placeholder}
                                                </span>
                                            ),
                                        },
                                        {
                                            id: 'occurredAt',
                                            header: copy.acmeHttp01.catalog
                                                .columns.occurredAt,
                                            cell: (attempt) => (
                                                <Time
                                                    value={attempt.occurredAt}
                                                />
                                            ),
                                        },
                                        {
                                            id: 'actor',
                                            header: copy.acmeHttp01.catalog
                                                .columns.actor,
                                            hideBelow: 'lg',
                                            cell: (attempt) => (
                                                <span className="font-mono text-xs">
                                                    {attempt.actorId ??
                                                        copy.common.placeholder}
                                                </span>
                                            ),
                                        },
                                    ]}
                                />
                            </section>
                        </>
                    ) : null}
                </div>
            </SheetContent>
        </Sheet>
    )
}
