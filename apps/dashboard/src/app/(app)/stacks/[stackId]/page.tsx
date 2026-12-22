'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import {
    STACKS_CLASSES,
    STACKS_COPY,
    STACKS_PATHS,
    STACKS_SEP,
} from '@/domains/stacks/copy'
import { stacksEndpoints } from '@/domains/stacks/endpoints'
import {
    useStack,
    useStackLogs,
    useStackOperations,
    useStackStatus,
} from '@/domains/stacks/hooks'
import {
    actionGate,
    boundLogLines,
    clampLogTail,
    describeStackError,
    formatOperation,
    formatTimestamp,
    type StackAction,
    type StackErrorView,
} from '@/domains/stacks/models'

export default function StackDetailPage() {
    const params = useParams<{ stackId: string }>()
    const stackId = params.stackId
    const stack = useStack(stackId)
    const status = useStackStatus(stackId)
    const operations = useStackOperations(stackId)
    const [tail, setTail] = useState('200')
    const logs = useStackLogs(stackId, { tail: clampLogTail(Number(tail)) })
    const [draftContent, setDraftContent] = useState('')
    const [draftPath, setDraftPath] = useState('')
    const [error, setError] = useState<StackErrorView | null>(null)
    const [busy, setBusy] = useState(false)

    const current = stack.data
    const capability =
        current === undefined
            ? null
            : {
                  status: current.status,
                  sourceKind: current.sourceKind,
                  sourceProvider: current.sourceProvider,
                  hasActiveOperation:
                      current.lastOperationId !== null &&
                      operations.data?.items.some(
                          (entry) =>
                              entry.id === current.lastOperationId &&
                              entry.status === 'running'
                      ) === true,
              }
    const boundedLogs = boundLogLines(
        (logs.data?.lines ?? []).map((entry) => ({ line: entry.line })),
        Number(tail)
    )
    const statusError =
        status.error === null ? null : describeStackError(status.error)

    async function callAction(action: StackAction) {
        if (current === undefined) return
        setError(null)
        if (action === 'down' || action === 'redeploy') {
            if (!window.confirm(STACKS_COPY.confirmDestructive)) return
        }
        setBusy(true)
        try {
            const input = { params: { stackId }, body: {} }
            if (action === 'up') await stacksEndpoints.up.call(input)
            else if (action === 'down') await stacksEndpoints.down.call(input)
            else if (action === 'redeploy')
                await stacksEndpoints.redeploy.call(input)
            else if (action === 'gitSync')
                await stacksEndpoints.gitSync.call(input)
            await Promise.all([
                stack.refetch(),
                status.refetch(),
                operations.refetch(),
            ])
        } catch (caught: unknown) {
            setError(describeStackError(caught))
        } finally {
            setBusy(false)
        }
    }

    async function submitUpdate() {
        if (current === undefined) return
        setError(null)
        setBusy(true)
        try {
            await stacksEndpoints.update.call({
                params: { stackId },
                body: {
                    expectedRowVersion: current.rowVersion,
                    ...(draftContent === ''
                        ? {}
                        : { composeContent: draftContent }),
                    ...(draftPath === '' ? {} : { composePath: draftPath }),
                },
            })
            setDraftContent('')
            setDraftPath('')
            await stack.refetch()
            await operations.refetch()
        } catch (caught: unknown) {
            setError(describeStackError(caught))
        } finally {
            setBusy(false)
        }
    }

    return (
        <PageFrame>
            <div className={STACKS_CLASSES.page}>
                <PageHeader
                    title={
                        current === undefined
                            ? STACKS_COPY.detailTitle
                            : current.name
                    }
                    description={STACKS_COPY.detailIntro}
                    actions={
                        <>
                            <AppLink
                                className={STACKS_CLASSES.stackLink}
                                href={STACKS_PATHS.list}
                            >
                                {STACKS_COPY.backToList}
                            </AppLink>
                            <Button
                                variant="secondary"
                                loading={stack.isFetching}
                                onClick={() => {
                                    void stack.refetch()
                                    void status.refetch()
                                    void logs.refetch()
                                    void operations.refetch()
                                }}
                            >
                                <RefreshCw aria-hidden />
                                {STACKS_COPY.refresh}
                            </Button>
                        </>
                    }
                />

                {current === undefined ? (
                    stack.error !== null ? (
                        <InlineAlert
                            tone="danger"
                            title={describeStackError(stack.error).title}
                        >
                            {describeStackError(stack.error).message}
                        </InlineAlert>
                    ) : (
                        <div className={STACKS_CLASSES.meta}>
                            {STACKS_COPY.loading}
                        </div>
                    )
                ) : (
                    <>
                        <Panel title={STACKS_COPY.detailTitle}>
                            <div className={STACKS_CLASSES.meta}>
                                {STACKS_COPY.fields.status}
                                {STACKS_SEP.colon}
                                {current.status}
                                {STACKS_SEP.dot}
                                {STACKS_COPY.fields.origin}
                                {STACKS_SEP.colon}
                                {current.origin}
                                {STACKS_SEP.dot}
                                {STACKS_COPY.fields.source}
                                {STACKS_SEP.colon}
                                {current.sourceKind}
                                {STACKS_SEP.dot}
                                {STACKS_COPY.rowVersion}
                                {STACKS_SEP.colon}
                                {String(current.rowVersion)}
                            </div>
                            <div className={STACKS_CLASSES.meta}>
                                {STACKS_COPY.currentHash}
                                {STACKS_SEP.colon}
                                {current.composeHash}
                            </div>
                            <div className={STACKS_CLASSES.meta}>
                                {STACKS_COPY.deployedHash}
                                {STACKS_SEP.colon}
                                {current.deployedHash ?? STACKS_SEP.empty}
                            </div>
                            <div className={STACKS_CLASSES.meta}>
                                {STACKS_COPY.lastError}
                                {STACKS_SEP.colon}
                                {current.lastError ?? STACKS_SEP.empty}
                            </div>
                            <div className={STACKS_CLASSES.meta}>
                                {STACKS_COPY.activeOperation}
                                {STACKS_SEP.colon}
                                {capability?.hasActiveOperation === true
                                    ? (current.lastOperationId ??
                                      STACKS_SEP.empty)
                                    : STACKS_COPY.noActiveOperation}
                            </div>
                            <pre className={STACKS_CLASSES.code}>
                                {current.composeContent}
                            </pre>
                        </Panel>

                        <Panel title={STACKS_COPY.actionsTitle}>
                            <div className={STACKS_CLASSES.actions}>
                                {(
                                    [
                                        'up',
                                        'down',
                                        'redeploy',
                                        'gitSync',
                                    ] as const
                                ).map((action) => {
                                    const gate = actionGate(capability!, action)
                                    return (
                                        <Button
                                            key={action}
                                            variant={
                                                gate.destructive
                                                    ? 'danger'
                                                    : 'secondary'
                                            }
                                            disabled={!gate.allowed || busy}
                                            onClick={() =>
                                                void callAction(action)
                                            }
                                        >
                                            {action === 'up'
                                                ? STACKS_COPY.up
                                                : action === 'down'
                                                  ? STACKS_COPY.down
                                                  : action === 'redeploy'
                                                    ? STACKS_COPY.redeploy
                                                    : STACKS_COPY.gitSync}
                                        </Button>
                                    )
                                })}
                            </div>
                            <div className={STACKS_CLASSES.meta}>
                                {STACKS_COPY.upHint}
                            </div>
                            <div className={STACKS_CLASSES.formGrid}>
                                <label className="grid gap-1.5 text-sm">
                                    <span className="font-medium">
                                        {STACKS_COPY.composePath}
                                    </span>
                                    <TextInput
                                        value={draftPath}
                                        onChange={(event) =>
                                            setDraftPath(event.target.value)
                                        }
                                        placeholder={current.composePath}
                                        mono
                                    />
                                </label>
                            </div>
                            <Textarea
                                aria-label={STACKS_COPY.update}
                                mono
                                rows={8}
                                value={draftContent}
                                onChange={(event) =>
                                    setDraftContent(event.target.value)
                                }
                                placeholder={STACKS_COPY.composeContent}
                            />
                            <div className={STACKS_CLASSES.actions}>
                                <Button
                                    variant="primary"
                                    loading={busy}
                                    disabled={
                                        !actionGate(capability!, 'update')
                                            .allowed
                                    }
                                    onClick={() => void submitUpdate()}
                                >
                                    {STACKS_COPY.update}
                                </Button>
                            </div>
                        </Panel>

                        {error === null ? null : (
                            <InlineAlert tone="danger" title={error.title}>
                                {error.message}
                                {error.succeeded.length === 0 ? null : (
                                    <div className={STACKS_CLASSES.meta}>
                                        {error.succeeded.join(', ')}
                                    </div>
                                )}
                                {error.failed.length === 0 ? null : (
                                    <div className={STACKS_CLASSES.meta}>
                                        {error.failed.join('; ')}
                                    </div>
                                )}
                                {error.operationId === null ? null : (
                                    <div className={STACKS_CLASSES.meta}>
                                        {error.operationId}
                                    </div>
                                )}
                                {error.manualPath === null ? null : (
                                    <div className={STACKS_CLASSES.meta}>
                                        {error.manualPath}
                                    </div>
                                )}
                            </InlineAlert>
                        )}

                        <Panel title={STACKS_COPY.status}>
                            {statusError === null ? (
                                (status.data?.services ?? []).length === 0 ? (
                                    <div className={STACKS_CLASSES.meta}>
                                        {STACKS_COPY.noLiveServices}
                                    </div>
                                ) : (
                                    <ul className={STACKS_CLASSES.list}>
                                        {(status.data?.services ?? []).map(
                                            (service) => (
                                                <li
                                                    key={service.service}
                                                    className={
                                                        STACKS_CLASSES.meta
                                                    }
                                                >
                                                    {service.service}
                                                    {STACKS_SEP.colon}
                                                    {service.status}
                                                    {service.containerId ===
                                                    null
                                                        ? ''
                                                        : ` (${service.containerId})`}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                )
                            ) : (
                                <InlineAlert
                                    tone="warn"
                                    title={statusError.title}
                                >
                                    {statusError.message}
                                    {statusError.manualPath === null ? null : (
                                        <div className={STACKS_CLASSES.meta}>
                                            {statusError.manualPath}
                                        </div>
                                    )}
                                </InlineAlert>
                            )}
                        </Panel>

                        <Panel title={STACKS_COPY.logs}>
                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    {STACKS_COPY.tail}
                                </span>
                                <TextInput
                                    value={tail}
                                    onChange={(event) =>
                                        setTail(event.target.value)
                                    }
                                    placeholder={STACKS_COPY.tail}
                                />
                            </label>
                            <pre className={STACKS_CLASSES.code}>
                                {boundedLogs.lines.join(STACKS_SEP.newline)}
                            </pre>
                        </Panel>

                        <Panel title={STACKS_COPY.operations}>
                            {(operations.data?.items ?? []).length === 0 ? (
                                <div className={STACKS_CLASSES.meta}>
                                    {STACKS_COPY.emptyOperations}
                                </div>
                            ) : (
                                <ul className={STACKS_CLASSES.list}>
                                    {(operations.data?.items ?? []).map(
                                        (entry) => {
                                            const view = formatOperation(entry)
                                            return (
                                                <li
                                                    key={view.id}
                                                    className={
                                                        STACKS_CLASSES.row
                                                    }
                                                >
                                                    <div>
                                                        {view.action}
                                                        {STACKS_SEP.dot}
                                                        {view.status}
                                                        {STACKS_SEP.dot}
                                                        {view.actor}
                                                    </div>
                                                    <div
                                                        className={
                                                            STACKS_CLASSES.meta
                                                        }
                                                    >
                                                        {formatTimestamp(
                                                            view.startedAt
                                                        )}
                                                        {STACKS_SEP.arrow}
                                                        {formatTimestamp(
                                                            view.finishedAt
                                                        )}
                                                        {STACKS_SEP.dot}
                                                        {view.serviceSummary}
                                                    </div>
                                                    {view.error ===
                                                    null ? null : (
                                                        <div
                                                            className={
                                                                STACKS_CLASSES.meta
                                                            }
                                                        >
                                                            {view.error}
                                                        </div>
                                                    )}
                                                </li>
                                            )
                                        }
                                    )}
                                </ul>
                            )}
                        </Panel>
                    </>
                )}
            </div>
        </PageFrame>
    )
}
