'use client'

import { Check, ChevronDown, ChevronUp, Copy, Download, Trash2 } from 'lucide-react'

import { LOG_LEVELS, type LogLevel } from './log-line'
import { consoleColor, consoleType } from './tokens'

import type { LogSearchState } from './log-search'
import type { CSSProperties, ReactNode, RefObject } from 'react'

export type CopyScope = 'visible' | 'filtered' | 'buffered'

export const COPY_SCOPE_LABEL: Record<CopyScope, string> = {
    visible: 'Visible',
    filtered: 'Filtered',
    buffered: 'Buffered',
}

const baseControl: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 26,
    padding: '0 8px',
    borderRadius: 4,
    border: `1px solid ${consoleColor.rule}`,
    background: 'transparent',
    color: consoleColor.dim,
    fontFamily: consoleType.fontFamily,
    fontSize: 12,
    lineHeight: '20px',
    cursor: 'pointer',
}

const activeControl: CSSProperties = {
    borderColor: consoleColor.accent,
    color: consoleColor.accent,
}

const disabledControl: CSSProperties = {
    opacity: 0.45,
    cursor: 'not-allowed',
}

function ToolButton({
    pressed,
    disabled,
    title,
    onClick,
    label,
    children,
}: {
    pressed?: boolean
    disabled?: boolean
    title?: string
    onClick: () => void
    label: string
    children: ReactNode
}) {
    return (
        <button
            type="button"
            aria-label={label}
            aria-pressed={pressed}
            title={title}
            disabled={disabled}
            onClick={onClick}
            style={{
                ...baseControl,
                ...(pressed ? activeControl : null),
                ...(disabled ? disabledControl : null),
            }}
        >
            {children}
        </button>
    )
}

/**
 * One toolbar row: search + match navigation, level chips with buffer-scoped
 * counts, follow/wrap/timestamps, then copy (scoped), download and clear.
 *
 * Fully controlled: the route owns `LogSearchState` (usually in the URL), so a
 * reload, Back or bookmark restores the exact view.
 */
export function LogToolbar({
    state,
    onPatch,
    counts,
    matchCount,
    matchIndex,
    onPrevMatch,
    onNextMatch,
    searchRef,
    copyScope,
    onCopyScopeChange,
    onCopy,
    copied,
    onDownload,
    onClear,
    canFollow,
    onToggleFollow,
    hasLines,
}: {
    state: LogSearchState
    onPatch: (patch: Partial<LogSearchState>) => void
    counts: Record<LogLevel, number>
    matchCount: number
    /** Zero-based current match, or -1. */
    matchIndex: number
    onPrevMatch: () => void
    onNextMatch: () => void
    searchRef: RefObject<HTMLInputElement | null>
    copyScope: CopyScope
    onCopyScopeChange: (scope: CopyScope) => void
    onCopy: () => void
    copied: boolean
    onDownload: () => void
    onClear: () => void
    canFollow: boolean
    onToggleFollow: () => void
    hasLines: boolean
}) {
    const searching = state.q.trim() !== ''

    const toggleLevel = (level: LogLevel) => {
        const active = state.levels.includes(level)
        const next = active
            ? state.levels.filter((value) => value !== level)
            : LOG_LEVELS.filter(
                  (value) => state.levels.includes(value) || value === level
              )
        onPatch({ levels: next })
    }

    return (
        <div
            className="flex flex-wrap items-center gap-2"
            style={{
                padding: '6px 10px',
                borderBottom: `1px solid ${consoleColor.rule}`,
                background: consoleColor.bg,
                color: consoleColor.fg,
            }}
        >
            <input
                ref={searchRef}
                type="search"
                value={state.q}
                onChange={(event) => {
                    onPatch({ q: event.target.value })
                }}
                onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    if (event.shiftKey) onPrevMatch()
                    else onNextMatch()
                }}
                placeholder="Search logs"
                aria-label="Search logs"
                spellCheck={false}
                className="w-40 sm:w-56"
                style={{
                    ...baseControl,
                    cursor: 'text',
                    color: consoleColor.fg,
                    padding: '0 8px',
                }}
            />

            <span
                role="status"
                aria-live="polite"
                style={{
                    color: consoleColor.dim,
                    fontFamily: consoleType.fontFamily,
                    fontSize: 12,
                    minWidth: 72,
                }}
            >
                {searching
                    ? matchCount === 0
                        ? 'No matches'
                        : `${String(matchIndex + 1)} of ${String(matchCount)}`
                    : ''}
            </span>

            <ToolButton
                label="Previous match"
                disabled={matchCount === 0}
                onClick={onPrevMatch}
            >
                <ChevronUp aria-hidden className="size-4" />
            </ToolButton>
            <ToolButton
                label="Next match"
                disabled={matchCount === 0}
                onClick={onNextMatch}
            >
                <ChevronDown aria-hidden className="size-4" />
            </ToolButton>

            <div
                className="flex items-center gap-1"
                role="group"
                aria-label="Levels"
            >
                {LOG_LEVELS.map((level) => (
                    <ToolButton
                        key={level}
                        label={`${level}: ${String(counts[level])} lines in buffer`}
                        pressed={state.levels.includes(level)}
                        onClick={() => {
                            toggleLevel(level)
                        }}
                    >
                        {level}
                        <span style={{ color: consoleColor.dim }}>
                            {counts[level]}
                        </span>
                    </ToolButton>
                ))}
            </div>

            <ToolButton
                label="Only matching lines"
                pressed={state.onlyMatches}
                disabled={!searching}
                onClick={() => {
                    onPatch({ onlyMatches: !state.onlyMatches })
                }}
            >
                Only matches
            </ToolButton>

            <ToolButton
                label="Follow new lines"
                pressed={state.follow}
                disabled={!canFollow}
                title={
                    canFollow
                        ? undefined
                        : 'This output is final, so there is nothing to follow.'
                }
                onClick={onToggleFollow}
            >
                Follow
            </ToolButton>

            <ToolButton
                label="Wrap long lines"
                pressed={state.wrap}
                onClick={() => {
                    onPatch({ wrap: !state.wrap })
                }}
            >
                Wrap
            </ToolButton>

            <ToolButton
                label="Show timestamps"
                pressed={state.timestamps}
                onClick={() => {
                    onPatch({ timestamps: !state.timestamps })
                }}
            >
                Time
            </ToolButton>

            <div className="ml-auto flex items-center gap-2">
                <select
                    value={copyScope}
                    onChange={(event) => {
                        const value = event.target.value
                        if (
                            value === 'visible' ||
                            value === 'filtered' ||
                            value === 'buffered'
                        )
                            onCopyScopeChange(value)
                    }}
                    aria-label="Copy scope"
                    style={{ ...baseControl, cursor: 'pointer' }}
                >
                    {(Object.keys(COPY_SCOPE_LABEL) as CopyScope[]).map(
                        (scope) => (
                            <option key={scope} value={scope}>
                                {COPY_SCOPE_LABEL[scope]}
                            </option>
                        )
                    )}
                </select>
                <ToolButton
                    label={`Copy ${COPY_SCOPE_LABEL[copyScope].toLowerCase()} lines`}
                    disabled={!hasLines}
                    onClick={onCopy}
                >
                    {copied ? (
                        <Check aria-hidden className="size-4" />
                    ) : (
                        <Copy aria-hidden className="size-4" />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                </ToolButton>
                <ToolButton
                    label="Download visible lines"
                    disabled={!hasLines}
                    onClick={onDownload}
                >
                    <Download aria-hidden className="size-4" />
                    Download
                </ToolButton>
                <ToolButton
                    label="Clear buffered lines"
                    disabled={!hasLines}
                    onClick={onClear}
                >
                    <Trash2 aria-hidden className="size-4" />
                    Clear
                </ToolButton>
            </div>
        </div>
    )
}
