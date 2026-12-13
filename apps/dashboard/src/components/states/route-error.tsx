'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useRef } from 'react'

import {
    Button,
    Missing,
    MonoId,
    PageFrame,
    buttonVariants,
    copyText,
    notify,
} from '@deployer/ui/dashboard'

import { useT } from '@/i18n/provider'
import { AppLink } from '@/lib/nav/app-link'
import { logger } from '@/lib/system/logger'
import { App, Unavailable } from '@/routes'

import { diagnosticsText, statusWord, toDiagnostics } from './error-diagnostics'

import type { ReactNode } from 'react'

export interface RouteErrorProps {
    /** The thrown value itself: it is `unknown` on purpose, not always an `Error`. */
    error: unknown
    /** Clears the boundary without re-fetching. `retry` is preferred when Next provides it. */
    reset?: () => void
    /** Re-fetches and clears the boundary. This is the button's action when present. */
    retry?: () => void
    /** Completes "The {area} could not be shown": "releases", "this node". */
    area?: string
    /** Outside the shell (the root boundary): centre it. */
    fullPage?: boolean
    /** Move focus to Try again once on mount. Later renders never steal focus. */
    autoFocusRetry?: boolean
    /** One sentence on what the failure did not touch. */
    reassurance?: string
    /**
     * The last-resort way out after repeated failed retries: a plain anchor, because a retry that
     * keeps failing is not worth another button.
     */
    reload?: { href: string; label: string }
}

/**
 * What a route shows when rendering it threw. Says what broke, what to try and where to go
 * instead; never apologises. The reference (when Next gives one) is what to quote when looking
 * the failure up in the server log.
 *
 * Used by every `error.tsx`, and by `src/app/error.tsx` with `fullPage`.
 */
export function RouteError({
    error,
    reset,
    retry,
    area,
    fullPage = false,
    autoFocusRetry = true,
    reassurance,
    reload,
}: RouteErrorProps) {
    const t = useT()
    const pathname = usePathname()
    const areaText = area ?? t('routeError.defaultArea')
    const reassuranceText = reassurance ?? t('routeError.reassuranceDefault')
    const diagnostics = toDiagnostics(error)
    const hasDiagnostics =
        diagnostics.status !== undefined ||
        diagnostics.code !== undefined ||
        diagnostics.correlationId !== undefined ||
        diagnostics.digest !== undefined ||
        diagnostics.details !== undefined

    const logged = useRef<unknown>(null)
    useEffect(() => {
        if (logged.current === error) return
        logged.current = error
        logger.child('route-error').error('route failed', error)
    }, [error])

    const primary = useRef<HTMLButtonElement>(null)
    const focused = useRef(false)
    useEffect(() => {
        if (!autoFocusRetry || focused.current) return
        const button = primary.current
        if (button === null) return
        focused.current = true
        button.focus({ preventScroll: true })
    }, [autoFocusRetry])

    const frame = (content: ReactNode) =>
        fullPage ? (
            <main className="grid min-h-dvh place-items-center p-4">
                {content}
            </main>
        ) : (
            <PageFrame>{content}</PageFrame>
        )

    if (diagnostics.notFound) {
        return frame(
            <Missing
                what={t('routeError.missingWhat')}
                hint={t('routeError.missingHint')}
                action={{ label: t('routeError.goToBoard'), href: App() }}
            />
        )
    }

    const recover = retry ?? reset

    const copyDiagnostics = () => {
        void copyText(diagnosticsText(diagnostics, pathname, new Date())).then(
            (copied) => {
                if (copied) notify.success(t('routeError.diagnosticsCopied'))
                else
                    notify.failure(
                        t('routeError.copyDiagnostics'),
                        t('routeError.copyFailedBody')
                    )
            }
        )
    }

    return frame(
        <div
            role="alert"
            className="border-border bg-card max-w-xl space-y-4 rounded-lg border p-6"
        >
            <div className="space-y-1">
                <h1 className="font-display text-xl leading-[26px] font-semibold">
                    {t('routeError.heading', { area: areaText })}
                </h1>
                <p className="text-muted-foreground">
                    {t('routeError.body')} {reassuranceText}
                    {reload === undefined
                        ? ` ${t('routeError.tryAgainHint')}`
                        : null}
                </p>
            </div>
            {hasDiagnostics ? (
                <dl className="border-border bg-muted/40 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm">
                    {diagnostics.status === undefined ? null : (
                        <>
                            <dt className="text-muted-foreground">
                                {t('routeError.status')}
                            </dt>
                            <dd>
                                {diagnostics.status} ·{' '}
                                {statusWord(diagnostics.status)}
                            </dd>
                        </>
                    )}
                    {diagnostics.code === undefined ? null : (
                        <>
                            <dt className="text-muted-foreground">
                                {t('routeError.code')}
                            </dt>
                            <dd className="font-mono text-xs break-words">
                                {diagnostics.code}
                            </dd>
                        </>
                    )}
                    {diagnostics.digest === undefined ? null : (
                        <>
                            <dt className="text-muted-foreground">
                                {t('routeError.reference')}
                            </dt>
                            <dd className="min-w-0">
                                <MonoId
                                    value={diagnostics.digest}
                                    label={t('routeError.errorReferenceLabel')}
                                />
                            </dd>
                        </>
                    )}
                    {diagnostics.correlationId === undefined ? null : (
                        <>
                            <dt className="text-muted-foreground">
                                {t('routeError.correlation')}
                            </dt>
                            <dd className="min-w-0">
                                <MonoId
                                    value={diagnostics.correlationId}
                                    label={t('routeError.correlationLabel')}
                                />
                            </dd>
                        </>
                    )}
                    {diagnostics.details === undefined ? null : (
                        <>
                            <dt className="text-muted-foreground">
                                {t('routeError.details')}
                            </dt>
                            <dd className="min-w-0">
                                <code className="font-mono text-xs break-words whitespace-pre-wrap">
                                    {diagnostics.details}
                                </code>
                            </dd>
                        </>
                    )}
                </dl>
            ) : null}
            <div className="flex flex-wrap gap-2">
                {recover === undefined ? null : (
                    <Button ref={primary} variant="primary" onClick={recover}>
                        {t('routeError.tryAgain')}
                    </Button>
                )}
                {reload === undefined ? null : (
                    <a
                        href={reload.href}
                        className={buttonVariants({ variant: 'secondary' })}
                    >
                        {reload.label}
                    </a>
                )}
                <Button asChild variant="secondary">
                    <AppLink href={App()}>{t('routeError.goToBoard')}</AppLink>
                </Button>
                {fullPage ? (
                    <a
                        href={Unavailable()}
                        className={buttonVariants({ variant: 'secondary' })}
                    >
                        {t('routeError.dashboardRecovery')}
                    </a>
                ) : null}
                {hasDiagnostics ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={copyDiagnostics}
                    >
                        {t('routeError.copyDiagnostics')}
                    </Button>
                ) : null}
            </div>
        </div>
    )
}
