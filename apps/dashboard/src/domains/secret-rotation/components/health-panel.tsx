'use client'

import {
    Button,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { copy } from '../copy'
import { useSecretRotationHealth } from '../hooks'
import { healthModel } from '../model'

/**
 * Scheduler health: the server's healthy/stale/never_ran answer with the lease,
 * last successful tick, grace and overdue/stale counts. A null or failed read is
 * never drawn as healthy.
 */
export function SecretRotationHealthPanel() {
    const query = useSecretRotationHealth()
    const model = query.data === undefined ? null : healthModel(query.data)
    const denied = query.data === undefined && isForbiddenError(query.error)
    const failed = query.data === undefined && query.isError && !denied
    const stale = query.data !== undefined && query.isError

    return (
        <Panel
            title={copy.health.title}
            description={copy.health.description}
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={query.isFetching}
                    onClick={() => {
                        void query.refetch()
                    }}
                >
                    {copy.page.refreshHealth}
                </Button>
            }
        >
            {query.isPending && query.data === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={4} />
                </div>
            ) : denied ? (
                <div className="p-4">
                    <InlineAlert title={copy.reads.deniedTitle}>
                        {copy.reads.deniedMessage(copy.reads.healthWhat)}
                    </InlineAlert>
                </div>
            ) : failed || model === null || query.data === undefined ? (
                <ReadError
                    what={copy.reads.healthWhat}
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : (
                <div className="space-y-4 p-4">
                    {stale ? (
                        <InlineAlert tone="warn" title={copy.reads.staleTitle}>
                            {copy.reads.staleMessage}
                        </InlineAlert>
                    ) : null}
                    <KeyValueList
                        items={[
                            {
                                label: copy.health.statusLabel,
                                value: (
                                    <span className="flex flex-wrap items-center gap-2">
                                        <StatusMark
                                            tone={model.tone}
                                            word={model.word}
                                        />
                                        <span className="text-muted-foreground text-sm">
                                            {model.reason}
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                label: copy.health.reasonLabel,
                                value: query.data.reason ?? copy.health.none,
                            },
                            {
                                label: copy.health.overdueLabel,
                                value: String(query.data.overduePolicies),
                            },
                            {
                                label: copy.health.staleLabel,
                                value: String(query.data.stalePolicies),
                            },
                            {
                                label: copy.health.lastSuccessLabel,
                                value:
                                    query.data.lastSuccessAt === null ? (
                                        copy.health.never
                                    ) : (
                                        <Time
                                            value={query.data.lastSuccessAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                            {
                                label: copy.health.leaseOwnerLabel,
                                value:
                                    query.data.leaseOwner ?? copy.health.none,
                                mono: query.data.leaseOwner !== null,
                            },
                            {
                                label: copy.health.leaseExpiresLabel,
                                value:
                                    query.data.leaseExpiresAt === null ? (
                                        copy.health.none
                                    ) : (
                                        <Time
                                            value={query.data.leaseExpiresAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                            {
                                label: copy.health.graceLabel,
                                value: String(query.data.graceSeconds),
                            },
                            {
                                label: copy.health.lastErrorLabel,
                                value: query.data.lastError ?? copy.health.none,
                                hidden: query.data.lastError === null,
                            },
                        ]}
                    />
                    <p className="text-muted-foreground text-sm">
                        {copy.health.note}
                    </p>
                </div>
            )}
        </Panel>
    )
}
