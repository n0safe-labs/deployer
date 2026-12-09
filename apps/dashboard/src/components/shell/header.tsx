'use client'

import { Bell, Menu, Search, X } from 'lucide-react'

import { Button, IconButton, Logo, Shortcut } from '@deployer/ui/dashboard'

import { useInbox } from '@/domains/inbox/hooks'
import { AppLink } from '@/lib/app-link'
import { useSession } from '@/lib/auth'
import { INBOX } from '@/lib/nav'

import { ConsoleNodeChip } from './console-node-chip'
import { OrganizationSwitcher } from './organization-switcher'
import { ThemeToggle } from './theme-toggle'

/**
 * The top bar: global and small. Left, the navigation toggle and wordmark (phone only, the rail
 * carries them from `md`); right, search / palette, the inbox and the theme. Pages own their
 * title and actions, so nothing here competes with them.
 */
function InboxLink() {
    const { data: session } = useSession()
    // No confirmed session, nobody to ask for an inbox: firing the list during the auth
    // gate's check returns 401 and would bounce a valid session to sign-in.
    const query = useInbox('open', { enabled: session != null })
    // Unknown is not zero: with no answer the bell shows no number at all.
    const count = query.data?.items.length
    const label =
        count === undefined || count === 0
            ? 'Inbox'
            : `Inbox, ${String(count)} ${count === 1 ? 'item needs' : 'items need'} you`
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
    return (
        <header className="bg-background/90 border-border sticky top-0 z-30 flex h-12 items-center gap-2 border-b px-4 backdrop-blur sm:px-8">
            <div className="flex items-center gap-2 md:hidden">
                <IconButton
                    aria-label={
                        navOpen ? 'Close navigation' : 'Open navigation'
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
                    aria-label="Search and commands"
                >
                    <span className="max-sm:sr-only">Search</span>
                    <Shortcut keys={['⌘', 'K']} className="max-sm:hidden" />
                </Button>
                <InboxLink />
                <ThemeToggle />
            </div>
        </header>
    )
}
