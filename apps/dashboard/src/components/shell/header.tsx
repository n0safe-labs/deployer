'use client'

import { Bell, Menu, Search, X } from 'lucide-react'

import { Button, IconButton, Logo, Shortcut } from '@deployer/ui/dashboard'

import { useBell } from '@/domains/inbox/hooks'
import { LocaleSwitcher } from '@/i18n/components/locale-switcher'
import { useT } from '@/i18n/core/provider'
import { AppLink } from '@/lib/nav/app-link'
import { docsUrl } from '@/lib/api/site-url'
import { useSession } from '@/lib/auth'
import { INBOX } from '@/lib/nav/nav'

import { ConsoleNodeChip } from './console-node-chip'
import { ShellDocsLink } from './docs-help-link'
import { OrganizationSwitcher } from './organization-switcher'
import { ThemeToggle } from './theme-toggle'

/**
 * The top bar: global and small. Left, the navigation toggle and wordmark (phone only, the rail
 * carries them from `md`); right, search / palette, the inbox and the theme. Pages own their
 * title and actions, so nothing here competes with them.
 */
function InboxLink() {
    const t = useT()
    const { data: session } = useSession()
    // No confirmed session, nobody to ask for an inbox: firing the list during the auth
    // gate's check returns 401 and would bounce a valid session to sign-in.
    const query = useBell({ enabled: session != null })
    // Unknown is not zero: with no answer the bell shows no number at all.
    // `unseen` is the open queue this person has not marked seen; it is a
    // count procedure, not the list, so the shell does not fetch every row.
    const count = query.data?.unseen
    const label =
        count === undefined || count === 0
            ? t('shell.inbox')
            : t(count === 1 ? 'shell.inboxCountOne' : 'shell.inboxCountMany', {
                  count,
              })
    return (
        <IconButton aria-label={label} asChild className="relative">
            <AppLink href={INBOX.href}>
                <Bell aria-hidden />
                {count ? (
                    <span
                        aria-hidden
                        className="bg-fault text-card absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold"
                    >
                        {count > 9 ? '9+' : count}
                    </span>
                ) : null}
            </AppLink>
        </IconButton>
    )
}

export function ShellHeader({
    navOpen,
    onToggleNav,
    onOpenSearch,
}: {
    navOpen: boolean
    onToggleNav: () => void
    onOpenSearch: () => void
}) {
    const t = useT()
    return (
        <header className="bg-background/90 border-border sticky top-0 z-30 flex h-12 items-center gap-2 border-b px-4 backdrop-blur sm:px-8">
            <div className="flex items-center gap-2 md:hidden">
                <IconButton
                    aria-label={
                        navOpen
                            ? t('shell.closeNavigation')
                            : t('shell.openNavigation')
                    }
                    aria-expanded={navOpen}
                    tooltip={false}
                    onClick={onToggleNav}
                    className="-ml-2"
                >
                    {navOpen ? <X aria-hidden /> : <Menu aria-hidden />}
                </IconButton>
                <Logo className="h-5" />
            </div>

            <div className="ml-auto flex items-center gap-1">
                <OrganizationSwitcher className="mr-1 hidden md:inline-flex" />
                <ConsoleNodeChip className="mr-1 hidden md:inline-flex" />
                <Button
                    size="sm"
                    onClick={onOpenSearch}
                    iconStart={<Search aria-hidden />}
                    className="text-muted-foreground mr-1"
                    aria-label={t('shell.searchAndCommands')}
                >
                    <span className="max-sm:sr-only">{t('shell.search')}</span>
                    <Shortcut keys={['⌘', 'K']} className="max-sm:hidden" />
                </Button>
                <InboxLink />
                <ShellDocsLink baseUrl={docsUrl()} />
                <div className="hidden sm:block">
                    <LocaleSwitcher compact />
                </div>
                <ThemeToggle />
            </div>
        </header>
    )
}
