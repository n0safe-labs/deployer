'use client'

import './globals.css'

import { useEffect } from 'react'

import { buttonVariants } from '@deployer/ui/dashboard'

/**
 * Replaces the root layout when the layout itself throws, so it renders its own `html` and
 * `body`. It uses only plain elements (no providers, no router, no theme context): at this point
 * none of them can be trusted to exist. The page falls back to system fonts and the light theme.
 */
export default function GlobalError({
    error,
    reset,
}: {
    error: Error & { digest?: string }
    reset: () => void
}) {
    useEffect(() => {
        console.error(error)
    }, [error])

    return (
        <html lang="en">
            <body className="bg-background text-foreground min-h-dvh antialiased">
                <main className="grid min-h-dvh place-items-center p-4">
                    <div
                        role="alert"
                        className="border-border bg-card max-w-xl space-y-4 rounded-lg border p-6"
                    >
                        <div className="space-y-1">
                            <h1 className="text-xl leading-[26px] font-semibold">
                                Deployer could not start
                            </h1>
                            <p className="text-muted-foreground">
                                The page failed before the app finished loading.
                                Your data is not affected. Try again; if it
                                keeps failing, reload the page or check that the
                                dashboard server is running.
                            </p>
                        </div>
                        {error.digest ? (
                            <p className="text-muted-foreground text-sm">
                                Error reference{' '}
                                <code className="font-mono">
                                    {error.digest}
                                </code>
                            </p>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                className={buttonVariants({
                                    variant: 'primary',
                                })}
                                onClick={reset}
                            >
                                Try again
                            </button>
                            {/* A plain anchor: the router may be the thing that broke. */}
                            <a
                                href="/"
                                className={buttonVariants({
                                    variant: 'secondary',
                                })}
                            >
                                Go to the Board
                            </a>
                        </div>
                    </div>
                </main>
            </body>
        </html>
    )
}
