'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import {
    Button,
    copyText,
    EmptyState,
    errorMessage,
    InlineAlert,
    notify,
    Panel,
    Time,
} from '@deployer/ui/dashboard'

import {
    useContainerTerminalHistory,
    useContainerTerminalSessions,
    useTerminal,
} from '@/domains/containers/hooks'
import { terminalHistoryTimeline } from '@/domains/containers/models'

export function TerminalTab({
    containerId,
    name,
    running,
}: {
    containerId: string
    name: string
    running: boolean
}) {
    const {
        session,
        lines,
        history,
        error,
        resizeError,
        opening,
        sendLine,
        resize,
        clear,
    } = useTerminal(containerId, running)
    const [value, setValue] = useState('')
    // Position in the history while pressing up/down; null means "typing a new line".
    const [cursor, setCursor] = useState<number | null>(null)
    const [draft, setDraft] = useState('')
    const [cols, setCols] = useState(120)
    const [rows, setRows] = useState(30)
    const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
        null
    )
    const inputRef = useRef<HTMLInputElement>(null)
    const scrollRef = useRef<HTMLDivElement>(null)

    const sessionsQuery = useContainerTerminalSessions(containerId, true)
    const storedSessions = sessionsQuery.data?.sessions ?? []
    const activeHistorySessionId =
        selectedSessionId ?? storedSessions[0]?.sessionId ?? ''
    const historyQuery = useContainerTerminalHistory(
        activeHistorySessionId,
        activeHistorySessionId !== ''
    )

    useEffect(() => {
        const node = scrollRef.current
        if (node) node.scrollTop = node.scrollHeight
    }, [lines])

    const prompt = `${session?.user ?? 'root'}@${name}:${session?.workingDir ?? '/'}#`

    function submit() {
        sendLine(value)
        setValue('')
        setCursor(null)
        setDraft('')
    }

    function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === 'ArrowUp') {
            event.preventDefault()
            if (history.length === 0) return
            const next =
                cursor === null ? history.length - 1 : Math.max(0, cursor - 1)
            if (cursor === null) setDraft(value)
            setCursor(next)
            setValue(history[next] ?? '')
        } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            if (cursor === null) return
            if (cursor >= history.length - 1) {
                setCursor(null)
                setValue(draft)
            } else {
                setCursor(cursor + 1)
                setValue(history[cursor + 1] ?? '')
            }
        } else if (event.key === 'l' && event.ctrlKey) {
            event.preventDefault()
            clear()
        }
    }

    async function copyOutput() {
        const text = lines
            .map((line) =>
                line.kind === 'input' ? `${prompt} ${line.text}` : line.text
            )
            .join('\n')
        const ok = await copyText(text)
        if (ok) notify.success('Terminal output copied')
        else
            notify.failure(
                'Copy output',
                new Error(
                    'The browser blocked clipboard access. Select the text and copy it by hand.'
                )
            )
    }

    const historyText = terminalHistoryTimeline(historyQuery.data?.events ?? [])

    return (
        <div className="space-y-4">
            {!running ? (
                <EmptyState
                    title="No shell while the container is stopped"
                    hint="Start the container to open a terminal in it. Persisted session history is below."
                />
            ) : (
                <>
                    {error !== null ? (
                        <InlineAlert tone="warn" title="Could not open a shell">
                            <p>{error}</p>
                        </InlineAlert>
                    ) : null}
                    <Panel
                        title="Terminal"
                        meta={name}
                        actions={
                            <div className="flex items-center gap-2">
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={clear}
                                    disabled={lines.length === 0}
                                >
                                    Clear
                                </Button>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={lines.length === 0}
                                    onClick={() => void copyOutput()}
                                >
                                    Copy output
                                </Button>
                            </div>
                        }
                    >
                        <div
                            ref={scrollRef}
                            className="bg-muted/50 focus-within:outline-ring h-[28rem] overflow-auto p-4 font-mono text-sm leading-5 focus-within:outline-2 focus-within:-outline-offset-2"
                            onClick={() => {
                                // A click that selects text must not steal focus from the selection.
                                if (window.getSelection()?.toString() === '')
                                    inputRef.current?.focus()
                            }}
                        >
                            <div
                                role="log"
                                aria-label={`Terminal output for ${name}`}
                                aria-live="polite"
                            >
                                {lines.map((line) =>
                                    line.kind === 'input' ? (
                                        <div
                                            key={line.id}
                                            className="break-all whitespace-pre-wrap"
                                        >
                                            <span className="text-live">
                                                {prompt}
                                            </span>{' '}
                                            {line.text}
                                        </div>
                                    ) : line.kind === 'error' ? (
                                        <pre
                                            key={line.id}
                                            className="text-fault font-mono break-all whitespace-pre-wrap"
                                        >
                                            {line.text}
                                        </pre>
                                    ) : (
                                        <pre
                                            key={line.id}
                                            className="font-mono break-all whitespace-pre-wrap"
                                        >
                                            {line.text}
                                        </pre>
                                    )
                                )}
                                {opening ? (
                                    <p className="text-muted-foreground">
                                        Opening a shell in the container…
                                    </p>
                                ) : null}
                            </div>
                            <form
                                className="flex items-baseline gap-2"
                                onSubmit={(event) => {
                                    event.preventDefault()
                                    submit()
                                }}
                            >
                                <span
                                    aria-hidden
                                    className="text-live shrink-0"
                                >
                                    {prompt}
                                </span>
                                <input
                                    ref={inputRef}
                                    aria-label={`Shell command in ${session?.workingDir ?? '/'}`}
                                    value={value}
                                    disabled={session === null}
                                    onChange={(event) => {
                                        setValue(event.target.value)
                                        setCursor(null)
                                    }}
                                    onKeyDown={onKeyDown}
                                    autoComplete="off"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    className="text-foreground min-w-0 flex-1 bg-transparent font-mono outline-none disabled:opacity-50"
                                />
                            </form>
                        </div>
                        <p className="text-muted-foreground border-border border-t px-4 py-2 text-xs">
                            Each line is sent to the container&apos;s shell. Up
                            and down arrows walk through earlier commands.
                            Ctrl+L clears this view.
                        </p>
                    </Panel>

                    <Panel
                        title="Terminal size"
                        description="The runtime reports whether its Docker exec transport can resize the PTY."
                        padded
                    >
                        <div className="space-y-3">
                            <div className="flex flex-wrap items-end gap-3">
                                <label className="text-sm">
                                    <span className="block">Columns</span>
                                    <input
                                        type="number"
                                        min={2}
                                        max={500}
                                        value={cols}
                                        onChange={(event) => {
                                            setCols(
                                                Number(event.target.value) || 80
                                            )
                                        }}
                                        className="border-border bg-background w-24 rounded border px-2 py-1 font-mono text-sm"
                                    />
                                </label>
                                <label className="text-sm">
                                    <span className="block">Rows</span>
                                    <input
                                        type="number"
                                        min={1}
                                        max={200}
                                        value={rows}
                                        onChange={(event) => {
                                            setRows(
                                                Number(event.target.value) || 24
                                            )
                                        }}
                                        className="border-border bg-background w-24 rounded border px-2 py-1 font-mono text-sm"
                                    />
                                </label>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={session === null}
                                    onClick={() => {
                                        resize(cols, rows)
                                    }}
                                >
                                    Apply size
                                </Button>
                            </div>
                            <InlineAlert
                                tone="info"
                                title="Resize needs docker-exec-resize"
                            >
                                <p>
                                    Resizing is only applied when the runtime
                                    exposes a Docker exec resize handle. When it
                                    does not, the runtime answers with a typed
                                    refusal instead of pretending the shell
                                    resized. Manual path: run{' '}
                                    <span className="font-mono">
                                        stty rows {rows} cols {cols}
                                    </span>{' '}
                                    inside the shell.
                                </p>
                            </InlineAlert>
                            {resizeError !== null ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Terminal was not resized"
                                >
                                    <p>{resizeError}</p>
                                </InlineAlert>
                            ) : null}
                        </div>
                    </Panel>
                </>
            )}

            <Panel
                title="Session history"
                meta={
                    sessionsQuery.data === undefined
                        ? 'Persisted terminal sessions'
                        : `${String(storedSessions.length)} persisted`
                }
                padded
            >
                {sessionsQuery.isError ? (
                    <InlineAlert
                        tone="warn"
                        title="Terminal session history is unavailable"
                    >
                        <p>{errorMessage(sessionsQuery.error)}</p>
                    </InlineAlert>
                ) : sessionsQuery.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading persisted sessions…
                    </p>
                ) : storedSessions.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No persisted terminal session yet. Sessions are stored
                        when a shell is opened.
                    </p>
                ) : (
                    <div className="space-y-3">
                        <div className="flex flex-wrap gap-2">
                            {storedSessions.map((stored) => (
                                <Button
                                    key={stored.sessionId}
                                    size="sm"
                                    variant={
                                        stored.sessionId ===
                                        activeHistorySessionId
                                            ? 'primary'
                                            : 'secondary'
                                    }
                                    onClick={() => {
                                        setSelectedSessionId(stored.sessionId)
                                    }}
                                >
                                    <span className="font-mono text-xs">
                                        {stored.sessionId.slice(0, 8)}
                                    </span>{' '}
                                    {stored.status}
                                </Button>
                            ))}
                        </div>
                        {storedSessions.find(
                            (entry) =>
                                entry.sessionId === activeHistorySessionId
                        ) ? (
                            <p className="text-muted-foreground text-xs">
                                Opened{' '}
                                <Time
                                    value={
                                        storedSessions.find(
                                            (entry) =>
                                                entry.sessionId ===
                                                activeHistorySessionId
                                        )?.openedAt ?? ''
                                    }
                                />
                                {storedSessions.find(
                                    (entry) =>
                                        entry.sessionId ===
                                        activeHistorySessionId
                                )?.closedAt ? (
                                    <>
                                        {' '}
                                        · closed{' '}
                                        <Time
                                            value={
                                                storedSessions.find(
                                                    (entry) =>
                                                        entry.sessionId ===
                                                        activeHistorySessionId
                                                )?.closedAt ?? ''
                                            }
                                        />
                                    </>
                                ) : null}
                            </p>
                        ) : null}
                        {historyQuery.isError ? (
                            <InlineAlert
                                tone="warn"
                                title="Session events are unavailable"
                            >
                                <p>{errorMessage(historyQuery.error)}</p>
                            </InlineAlert>
                        ) : historyQuery.isPending ? (
                            <p className="text-muted-foreground text-sm">
                                Reading persisted events…
                            </p>
                        ) : historyQuery.data !== undefined &&
                          historyQuery.data.events.length > 0 ? (
                            <pre className="bg-muted/50 max-h-64 overflow-auto rounded p-3 font-mono text-xs whitespace-pre-wrap">
                                {historyText}
                            </pre>
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                This session has no persisted events.
                            </p>
                        )}
                    </div>
                )}
            </Panel>
        </div>
    )
}
