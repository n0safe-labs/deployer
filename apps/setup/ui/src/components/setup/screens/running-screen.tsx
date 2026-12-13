import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Button,
    CodeBlock,
    Disclosure,
    InlineAlert,
    LogViewer,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    Spinner,
    StatusMark,
    detectLevel,
    type LogLine,
} from '@deployer/ui/dashboard'

import { buildTasks, taskCounts } from '@/lib/tasks'
import type { ConnectionState } from '@/session/use-setup-session'
import type {
    SetupSnapshot,
    SetupStreamEvent,
} from '@/transport/session-channel'

import { TaskList } from './progress'

interface Props {
    snapshot: SetupSnapshot
    events: readonly SetupStreamEvent[]
    connection: ConnectionState
    /** Retry the failed phase with the same operation. */
    onRetry: () => void
    /** Go back and change the answers. Only before the gate opens. */
    onChangeAnswers: (() => void) | null
    /** Cancel a pre-gate run. */
    onCancel: (() => void) | null
    onReconnect: () => void
    retrying: boolean
    cancelling: boolean
}

function terminalMessage(events: readonly SetupStreamEvent[]): string | null {
    const terminal = [...events]
        .reverse()
        .find((event) => event.type === 'terminal' || event.type === 'state')
    if (terminal === undefined) return null
    if (terminal.type === 'terminal') return terminal.message ?? null
    return terminal.message ?? null
}

/**
 * A run in progress: the live steps, the log, and what to do if it stops.
 *
 * The snapshot is authoritative; event deltas refine it. The screen never
 * converts a browser failure into "setup failed" and never shows progress the
 * server did not report.
 */
export function RunningScreen({
    snapshot,
    events,
    connection,
    onRetry,
    onChangeAnswers,
    onCancel,
    onReconnect,
    retrying,
    cancelling,
}: Props) {
    const tasks = useMemo(
        () => buildTasks(snapshot, events),
        [snapshot, events]
    )
    const { done, total } = taskCounts(tasks)
    const [changeArmed, setChangeArmed] = useState(false)

    const failed =
        snapshot.status === 'failed' ||
        events.some(
            (event) => event.type === 'terminal' && event.status === 'failed'
        )
    const cancelled = snapshot.status === 'cancelled'
    const succeeded = snapshot.status === 'succeeded'
    const applying = snapshot.status === 'applying'
    const failure = failed
        ? (snapshot.error?.message ??
          terminalMessage(events) ??
          'Setup failed.')
        : null

    const logLines = useMemo<LogLine[]>(
        () =>
            tasks.flatMap((task) =>
                task.logs.map((text, index) => {
                    const level = detectLevel(text)
                    return {
                        id: `${task.id}:${String(index)}`,
                        text: `${task.label}: ${text}`,
                        ...(level === undefined ? {} : { level }),
                    }
                })
            ),
        [tasks]
    )

    const overall =
        failure !== null
            ? ({ tone: 'fault', word: 'Stopped' } as const)
            : succeeded
              ? ({ tone: 'live', word: 'Installed' } as const)
              : cancelled
                ? ({ tone: 'idle', word: 'Cancelled' } as const)
                : tasks.length === 0
                  ? ({ tone: 'motion', word: 'Starting' } as const)
                  : ({ tone: 'motion', word: 'Running' } as const)

    const title = succeeded
        ? 'Setup is complete'
        : failed
          ? 'Setup stopped'
          : cancelled
            ? 'Setup was cancelled'
            : 'Installing Deployer'

    const description = failed
        ? 'The failing step is marked below. Nothing was torn down, so the phase can run again.'
        : succeeded
          ? 'The platform is installed and converged.'
          : cancelled
            ? 'Nothing was installed. You can change the answers and start again.'
            : 'This usually takes about a minute. You can reload this page; progress is kept on the server.'

    return (
        <PageFrame>
            <PageHeader
                title={title}
                meta={<StatusMark tone={overall.tone} word={overall.word} />}
                description={description}
            />

            {connection.state === 'reconnecting' ? (
                <InlineAlert
                    tone="warn"
                    title="Reconnecting to setup"
                    action={
                        <Button
                            size="sm"
                            iconStart={<RefreshCw aria-hidden />}
                            onClick={onReconnect}
                        >
                            Reconnect now
                        </Button>
                    }
                >
                    The connection dropped (attempt {connection.attempt}).
                    {connection.error === null
                        ? ' Your progress is kept on the server.'
                        : ` ${connection.error}`}
                </InlineAlert>
            ) : null}

            <Panel
                title="Steps"
                meta={
                    total > 0
                        ? `${String(done)} of ${String(total)} reported done`
                        : undefined
                }
            >
                {total === 0 ? (
                    <div className="flex items-center gap-3 px-4 py-6">
                        <Spinner label="Waiting for setup" />
                        <p className="text-muted-foreground">
                            Waiting for the setup service to report its first
                            step.
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="border-border border-b px-4 py-3">
                            <ProgressBar
                                value={snapshot.progressPercent}
                                label="Install progress reported by the engine"
                                tone={
                                    failure !== null
                                        ? 'fault'
                                        : succeeded
                                          ? 'live'
                                          : 'motion'
                                }
                            />
                            <p className="text-muted-foreground mt-1.5">
                                Counts the steps announced so far; more can
                                appear as setup moves on.
                            </p>
                        </div>
                        <TaskList tasks={tasks} />
                    </>
                )}
            </Panel>

            {failure !== null ? (
                <InlineAlert tone="danger" title="Setup stopped">
                    <div className="space-y-3">
                        <CodeBlock
                            code={failure}
                            label="Error message"
                            wrap
                            maxHeight="10rem"
                        />
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="primary"
                                loading={retrying}
                                iconStart={<RefreshCw aria-hidden />}
                                onClick={onRetry}
                            >
                                Retry the failed phase
                            </Button>
                            {onChangeAnswers !== null ? (
                                changeArmed ? (
                                    <Button
                                        variant="quiet"
                                        loading={cancelling}
                                        onClick={onChangeAnswers}
                                    >
                                        Discard this run and change answers
                                    </Button>
                                ) : (
                                    <Button
                                        variant="quiet"
                                        onClick={() => {
                                            setChangeArmed(true)
                                        }}
                                    >
                                        Change my answers
                                    </Button>
                                )
                            ) : null}
                        </div>
                        {changeArmed ? (
                            <p className="text-muted-foreground">
                                The server keeps the failed run and its log.
                                Starting over creates a new draft from your
                                answers; it does not erase the record.
                            </p>
                        ) : null}
                    </div>
                </InlineAlert>
            ) : null}

            {cancelled && onChangeAnswers !== null ? (
                <Button variant="primary" onClick={onChangeAnswers}>
                    Change the answers and start again
                </Button>
            ) : null}

            {applying && !snapshot.gate.open && onCancel !== null ? (
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        variant="quiet"
                        loading={cancelling}
                        onClick={onCancel}
                    >
                        Cancel before installation starts
                    </Button>
                    <p className="text-muted-foreground">
                        Cancelling is only possible before the gate opens.
                    </p>
                </div>
            ) : null}

            {snapshot.operationId === null ? null : (
                <p className="text-muted-foreground">
                    Operation{' '}
                    <span className="font-mono">{snapshot.operationId}</span>
                </p>
            )}

            {logLines.length > 0 ? (
                <Disclosure
                    key={failure === null ? 'running' : 'failed'}
                    title="Live output"
                    meta={`${String(logLines.length)} lines`}
                    defaultOpen={failure !== null}
                >
                    <LogViewer
                        label="Setup output"
                        lines={logLines}
                        height="min(50dvh, 360px)"
                    />
                </Disclosure>
            ) : null}
        </PageFrame>
    )
}
