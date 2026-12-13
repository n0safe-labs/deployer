'use client'

import {
    Button,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Switch,
    Time,
} from '@deployer/ui/dashboard'

import {
    offlineRefusalFromError,
    OFFLINE_READ_ONLY_MESSAGE,
} from '@/lib/offline/policy'
import { useOnline } from '@/lib/offline/use-online'

import { costText, tokenText } from '../models'

import type { AiStatus, AiUsage } from '../types'

/**
 * The provider, both kill switches and the token/cost ledger.
 *
 * The panel only ever renders the provider and model names; the contract has a
 * `keyPresent` boolean and never a key, and that boolean is as far as this screen
 * goes. A refusal is typed: `ai_not_configured` and `ai_disabled` are states, not
 * errors, and both are said in plain words.
 *
 * Changing the switch is a platform capability. Everyone else reads the same
 * state without a control, because a hidden switch is clearer than a disabled one.
 * The environment switch (`AI_DISABLED`) is a hard stop the stored row cannot
 * override, so the control explains that instead of pretending a flip would work.
 */
export function ProviderPanel({
    status,
    usage,
    pending,
    usagePending,
    error,
    usageError,
    onRetry,
    onRetryUsage,
    canManage,
    controlPending,
    controlError,
    onSetEnabled,
}: {
    status: AiStatus | undefined
    usage: AiUsage | undefined
    pending: boolean
    usagePending: boolean
    error: unknown
    usageError: unknown
    onRetry: () => void
    onRetryUsage: () => void
    canManage: boolean
    controlPending: boolean
    controlError: unknown
    onSetEnabled: (enabled: boolean) => void
}) {
    const online = useOnline()
    const totals = usage?.totals
    const control = status?.control
    const controlOffline = offlineRefusalFromError(controlError)

    return (
        <Panel
            title="Provider and control"
            description="The configured provider and model, both kill switches and the recorded usage. No key is ever shown."
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={pending}
                    onClick={onRetry}
                >
                    Refresh
                </Button>
            }
            padded
        >
            {pending && status === undefined ? (
                <SkeletonRows rows={5} />
            ) : error !== null && status === undefined ? (
                <ReadError what="the AI provider status" onRetry={onRetry} />
            ) : status === undefined ? null : (
                <div className="space-y-4">
                    <KeyValueList
                        items={[
                            {
                                label: 'Provider',
                                value: status.provider ?? 'Not configured',
                                mono: status.provider !== null,
                            },
                            {
                                label: 'Model',
                                value: status.model ?? 'Not configured',
                                mono: status.model !== null,
                            },
                            {
                                label: 'Endpoint',
                                value: status.baseUrl ?? 'Not configured',
                                mono: status.baseUrl !== null,
                            },
                            {
                                label: 'Key',
                                value: status.keyPresent
                                    ? 'Present'
                                    : 'Not configured',
                            },
                            {
                                label: 'Configuration',
                                value: (
                                    <StatusMark
                                        tone={
                                            status.configured ? 'live' : 'idle'
                                        }
                                        word={
                                            status.configured
                                                ? 'Configured'
                                                : 'Not configured'
                                        }
                                    />
                                ),
                            },
                            {
                                label: 'Assistant',
                                value: (
                                    <StatusMark
                                        tone={
                                            status.canSuggest ? 'live' : 'idle'
                                        }
                                        word={
                                            status.canSuggest
                                                ? 'Ready to answer'
                                                : 'Cannot answer'
                                        }
                                    />
                                ),
                            },
                            {
                                label: 'Stored switch',
                                value:
                                    control === undefined ? (
                                        'Not recorded'
                                    ) : (
                                        <StatusMark
                                            tone={
                                                control.storedEnabled
                                                    ? 'live'
                                                    : 'idle'
                                            }
                                            word={
                                                control.storedEnabled
                                                    ? 'Enabled'
                                                    : 'Disabled'
                                            }
                                        />
                                    ),
                            },
                            {
                                label: 'Environment switch',
                                value:
                                    control === undefined ? (
                                        'Not recorded'
                                    ) : (
                                        <StatusMark
                                            tone={
                                                control.envDisabled
                                                    ? 'idle'
                                                    : 'live'
                                            }
                                            word={
                                                control.envDisabled
                                                    ? 'Disabled by AI_DISABLED'
                                                    : 'Not set'
                                            }
                                        />
                                    ),
                            },
                            {
                                label: 'Changed',
                                value:
                                    control === undefined ||
                                    control.updatedAt === null ? (
                                        'Never changed by an operator'
                                    ) : (
                                        <Time value={control.updatedAt} />
                                    ),
                            },
                            {
                                label: 'Changed by',
                                value: control?.updatedBy ?? null,
                                hidden:
                                    control === undefined ||
                                    control.updatedBy === null,
                            },
                            {
                                label: 'Reason',
                                value: control?.reason ?? null,
                                hidden:
                                    control === undefined ||
                                    control.reason === null ||
                                    control.reason.trim() === '',
                            },
                            {
                                label: 'Timeout',
                                value: `${String(status.timeoutMs)} ms`,
                            },
                            {
                                label: 'Max output',
                                value: `${String(status.maxOutputTokens)} tokens`,
                            },
                            {
                                label: 'Input price',
                                value: costText(status.pricing.inputPer1mUsd),
                                hidden: status.pricing.inputPer1mUsd === null,
                            },
                            {
                                label: 'Output price',
                                value: costText(status.pricing.outputPer1mUsd),
                                hidden: status.pricing.outputPer1mUsd === null,
                            },
                        ]}
                    />

                    {status.configured ? null : (
                        <InlineAlert tone="info" title="AI is not configured">
                            <span className="font-mono text-xs">
                                ai_not_configured
                            </span>
                            <br />
                            No provider, model or key is configured on this
                            platform, so the assistant refuses before any
                            request leaves the server.
                        </InlineAlert>
                    )}

                    {control?.enabled === false ? (
                        <InlineAlert
                            tone="warn"
                            title="AI is disabled by the kill switch"
                        >
                            <span className="font-mono text-xs">
                                ai_disabled
                            </span>
                            <br />
                            No provider is called while the switch is off.
                            {control.envDisabled
                                ? ' The deployment environment (AI_DISABLED) is the hard stop; the stored switch cannot override it.'
                                : canManage
                                  ? ' Turn it back on below when the incident is over.'
                                  : ' Only a platform administrator can turn it back on.'}
                        </InlineAlert>
                    ) : null}

                    {status.problems.length > 0 ? (
                        <InlineAlert tone="warn" title="Configuration problems">
                            <ul className="list-disc space-y-1 pl-5">
                                {status.problems.map((problem) => (
                                    <li key={problem}>{problem}</li>
                                ))}
                            </ul>
                        </InlineAlert>
                    ) : null}

                    {status.degradation.length > 0 ? (
                        <InlineAlert tone="info" title="Degradation">
                            <ul className="list-disc space-y-1 pl-5">
                                {status.degradation.map((reason) => (
                                    <li key={reason}>{reason}</li>
                                ))}
                            </ul>
                        </InlineAlert>
                    ) : null}

                    {canManage ? (
                        <div className="border-border border-t pt-4">
                            <Switch
                                checked={status.control.storedEnabled}
                                disabled={
                                    controlPending ||
                                    status.control.envDisabled ||
                                    !online
                                }
                                onCheckedChange={onSetEnabled}
                                label="Assistant enabled"
                                description={
                                    !online
                                        ? 'Offline — read-only (offline_read_only). The switch was not changed; reconnect, then act.'
                                        : status.control.envDisabled
                                          ? 'The deployment environment disables the assistant; the stored switch cannot override AI_DISABLED.'
                                          : 'The day-to-day kill switch. It can never re-enable what the deployment environment disabled.'
                                }
                            />
                            {controlError === null ? null : (
                                <InlineAlert
                                    tone="danger"
                                    title="The kill switch was not changed"
                                    className="mt-3"
                                >
                                    {controlOffline
                                        ? OFFLINE_READ_ONLY_MESSAGE
                                        : 'The server refused the change. Reload and check the current state before trying again.'}
                                </InlineAlert>
                            )}
                        </div>
                    ) : (
                        <p className="text-muted-foreground border-border border-t pt-4 text-sm">
                            Read-only: changing the kill switch needs the
                            platform settings capability.
                        </p>
                    )}

                    <div className="border-border border-t pt-4">
                        <h3 className="font-display text-lg font-semibold">
                            Token and cost ledger
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            One row per attempt, including refusals. A value the
                            provider did not report is “Not recorded”, never 0.
                        </p>
                        {usagePending && usage === undefined ? (
                            <SkeletonRows rows={4} />
                        ) : usageError !== null && usage === undefined ? (
                            <ReadError
                                what="the AI usage ledger"
                                onRetry={onRetryUsage}
                            />
                        ) : usage === undefined ? null : (
                            <>
                                <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Attempts
                                        </dt>
                                        <dd>{totals?.attempts ?? 0}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Succeeded
                                        </dt>
                                        <dd>{totals?.succeeded ?? 0}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Refused
                                        </dt>
                                        <dd>{totals?.refused ?? 0}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Failed
                                        </dt>
                                        <dd>{totals?.failed ?? 0}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Input tokens
                                        </dt>
                                        <dd>
                                            {tokenText(totals?.inputTokens)}
                                        </dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Output tokens
                                        </dt>
                                        <dd>
                                            {tokenText(totals?.outputTokens)}
                                        </dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Cost
                                        </dt>
                                        <dd>{costText(totals?.costUsd)}</dd>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <dt className="text-muted-foreground">
                                            Since
                                        </dt>
                                        <dd>
                                            <Time value={usage.since} />
                                        </dd>
                                    </div>
                                </dl>
                                {usage.priced ? null : (
                                    <p className="text-muted-foreground mt-2 text-sm">
                                        No input/output price is configured, so
                                        a cost cannot be recorded.
                                    </p>
                                )}
                                {totals !== undefined &&
                                (totals.unknownTokenAttempts > 0 ||
                                    totals.unknownCostAttempts > 0) ? (
                                    <p className="text-muted-foreground mt-2 text-sm">
                                        {String(totals.unknownTokenAttempts)}{' '}
                                        attempt
                                        {totals.unknownTokenAttempts === 1
                                            ? ''
                                            : 's'}{' '}
                                        had no token report;{' '}
                                        {String(totals.unknownCostAttempts)} had
                                        no price. The sums are withheld rather
                                        than undercounted.
                                    </p>
                                ) : null}
                                {usage.bounded ? (
                                    <p className="text-muted-foreground mt-2 text-sm">
                                        The window hit the row cap; these totals
                                        describe the bounded window, not all
                                        history.
                                    </p>
                                ) : null}
                            </>
                        )}
                    </div>
                </div>
            )}
        </Panel>
    )
}
