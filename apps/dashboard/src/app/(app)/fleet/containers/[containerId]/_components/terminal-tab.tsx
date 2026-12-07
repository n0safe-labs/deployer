'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import {
    Button,
    copyText,
    EmptyState,
    InlineAlert,
    notify,
    Panel,
} from '@deployer/ui/dashboard'

import { useTerminal } from '@/domains/containers/hooks'

export function TerminalTab({
    containerId,
    name,
    running,
}: {
    containerId: string
    name: string
    running: boolean
}) {
    const { session, lines, history, error, opening, sendLine, clear } =
        useTerminal(containerId, running)
    const [value, setValue] = useState('')
    // Position in the history while pressing up/down; null means "typing a new line".
    const [cursor, setCursor] = useState<number | null>(null)
    const [draft, setDraft] = useState('')
    const inputRef = useRef<HTMLInputElement>(null)
    const scrollRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const node = scrollRef.current
        if (node) node.scrollTop = node.scrollHeight
    }, [lines])

    if (!running) {
        return (
            <EmptyState
                title="No shell while the container is stopped"
                hint="Start the container to open a terminal in it."
            />
        )
    }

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

    return (
        <div className="space-y-4">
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
                                    <span className="text-live">{prompt}</span>{' '}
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
                        <span aria-hidden className="text-live shrink-0">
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
                    Each line is sent to the container&apos;s shell. Up and down
                    arrows walk through earlier commands. Ctrl+L clears this
                    view.
                </p>
            </Panel>
        </div>
    )
}
