'use client'

import { Suspense, useCallback, useState, type ReactNode } from 'react'

import { SkeletonCard, useCommandShortcut } from '@deployer/ui/dashboard'

import { ShortcutsDialog } from '@/domains/preferences/shortcuts-dialog'
import { useTreeUndoShortcut } from '@/domains/tree/core/store'
import { useT } from '@/i18n/core/provider'

import { CommandMenu } from './command-menu'
import { ShellHeader } from './header'
import { NavDrawer } from './nav-drawer'
import { NavigationProgress } from './navigation-progress'
import { Rail } from './rail'
import { useGoToKeys } from './use-go-to-keys'

/**
 * Rail on the left from `md` up; a drawer below it. The top bar carries what is global (search,
 * inbox, theme). Page content is wrapped in a Suspense boundary so any page can use
 * `useSearchParams` (URL state) without opting out of static rendering.
 */
export function AppShell({ children }: { children: ReactNode }) {
    const t = useT()
    useTreeUndoShortcut()
    const [navOpen, setNavOpen] = useState(false)
    const [searchOpen, setSearchOpen] = useState(false)
    const [shortcutsOpen, setShortcutsOpen] = useState(false)
    const showShortcuts = useCallback(() => {
        setShortcutsOpen(true)
    }, [])

    useCommandShortcut(() => {
        setSearchOpen(true)
    })
    useGoToKeys(searchOpen || navOpen, showShortcuts)

    return (
        <div className="min-h-dvh md:flex">
            <NavigationProgress />

            <a
                href="#main"
                className="bg-card text-foreground border-border sr-only z-50 rounded-lg border px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
            >
                {t('shell.skipToContent')}
            </a>

            <aside className="sticky top-0 hidden h-dvh shrink-0 md:block">
                <Rail />
            </aside>

            <NavDrawer
                open={navOpen}
                onClose={() => {
                    setNavOpen(false)
                }}
            />

            <div className="flex min-w-0 flex-1 flex-col">
                <ShellHeader
                    navOpen={navOpen}
                    onToggleNav={() => {
                        setNavOpen((value) => !value)
                    }}
                    onOpenSearch={() => {
                        setSearchOpen(true)
                    }}
                />

                <main
                    id="main"
                    className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-8 sm:py-8"
                >
                    <Suspense fallback={<SkeletonCard lines={4} />}>
                        {children}
                    </Suspense>
                </main>
            </div>

            <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} />
            <ShortcutsDialog
                open={shortcutsOpen}
                onOpenChange={setShortcutsOpen}
            />
        </div>
    )
}
