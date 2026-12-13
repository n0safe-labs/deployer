'use client'

import { useEffect, useId, useMemo } from 'react'

import { cn } from '../lib/cn'
import { highlightDevtools } from '../lib/devtools-registry/devtools-registry'
import { highlighter } from '../lib/highlight'

import { CopyButton } from './copy-button'

/**
 * A block of machine text: a command, a config file, a certificate. Monospace, scrolls inside
 * itself (never widens the page), and has a copy button. For streaming output use `LogViewer`.
 *
 * Tokens come from TanStack Highlight (class-based, so the theme lives in CSS), and the text is
 * rendered as React spans — no `dangerouslySetInnerHTML`. Pass `lang` when the format is known;
 * the default `plaintext` keeps commands and unknown payloads uncoloured instead of guessing.
 *
 * ```tsx
 * <CodeBlock label="Install command" code="curl -fsSL https://… | sh" lang="shell" />
 * ```
 */
export function CodeBlock({
    code,
    label,
    lang = 'plaintext',
    wrap = false,
    copy = true,
    maxHeight = '24rem',
    className,
}: {
    code: string
    /** Names the block for screen readers and the copy button. */
    label: string
    /** TanStack Highlight language id; unknown ids fall back to plaintext. */
    lang?: string
    wrap?: boolean
    copy?: boolean
    maxHeight?: string
    className?: string
}) {
    const tokens = useMemo(
        () => highlighter.tokenize(code, { lang }).tokens,
        [code, lang]
    )
    const id = useId()

    useEffect(() => {
        if (process.env.NODE_ENV === 'production') return
        highlightDevtools.register({
            id,
            title: label,
            fields: {
                language: highlighter.normalizeLanguage(lang),
                tokens: tokens.length,
                characters: code.length,
                lines: code.split('\n').length,
                wrapped: wrap,
            },
        })
        return () => {
            highlightDevtools.unregister(id)
        }
    }, [id, label, lang, tokens, code, wrap])

    return (
        <div
            className={cn(
                'border-border bg-muted/50 relative rounded-lg border',
                className
            )}
        >
            <pre
                tabIndex={0}
                aria-label={label}
                style={{ maxHeight }}
                className={cn(
                    'overflow-auto p-4 pr-12 font-mono text-sm leading-5',
                    wrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre'
                )}
            >
                <code>
                    {tokens.map((token, index) =>
                        token.className ? (
                            <span
                                key={index}
                                className={`th-${token.className}`}
                            >
                                {token.value}
                            </span>
                        ) : (
                            token.value
                        )
                    )}
                </code>
            </pre>
            {copy ? (
                <div className="absolute top-2 right-2">
                    <CopyButton value={code} label={label.toLowerCase()} />
                </div>
            ) : null}
        </div>
    )
}
