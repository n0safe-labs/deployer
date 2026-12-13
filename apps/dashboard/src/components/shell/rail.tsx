'use client'

import { usePathname, useRouter } from 'next/navigation'

import { Logo } from '@deployer/ui/dashboard'

import { useT } from '@/i18n/provider'
import { AppLink } from '@/lib/nav/app-link'
import { authClient, useSession } from '@/lib/auth'
import { ADMIN, activeNavHref, WORK, type NavItem } from '@/lib/nav/nav'
import { cn } from '@/lib/style/utils'
import { App, Signin } from '@/routes'

function NavLink({
    item,
    active,
    onNavigate,
}: {
    item: NavItem
    active: boolean
    onNavigate?: () => void
}) {
    const t = useT()
    const Icon = item.icon
    return (
        <AppLink
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'group/nav relative flex h-10 items-center gap-3 rounded-md px-3 text-[15px] font-medium transition-colors',
                active
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                    : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground'
            )}
        >
            {active ? (
                <span
                    aria-hidden
                    className="bg-sidebar-primary absolute inset-y-2 left-0 w-[3px] rounded-full"
                />
            ) : null}
            <Icon className="size-[18px] shrink-0" aria-hidden />
            {t(item.labelKey)}
            {item.key ? (
                <span
                    aria-hidden
                    className="text-sidebar-foreground/40 ml-auto font-mono text-[11px] opacity-0 transition-opacity group-hover/nav:opacity-100 group-focus-visible/nav:opacity-100"
                >
                    g {item.key}
                </span>
            ) : null}
        </AppLink>
    )
}

/**
 * The left rail. Ink in both themes: it is the one fixed anchor. Daily work on
 * top, administration below, the signed-in person at the foot.
 */
export function Rail({ onNavigate }: { onNavigate?: () => void }) {
    const t = useT()
    const pathname = usePathname()
    const router = useRouter()
    const { data: session } = useSession()
    const activeHref = activeNavHref(pathname, [...WORK, ...ADMIN])

    async function signOut() {
        await authClient.signOut()
        router.replace(Signin())
    }

    return (
        <div className="bg-sidebar text-sidebar-foreground flex h-full w-[232px] flex-col">
            <div className="px-5 pt-5 pb-6">
                <AppLink
                    href={App()}
                    onClick={onNavigate}
                    aria-label={t('shell.home')}
                    className="focus-visible:ring-sidebar-ring block w-fit rounded-sm focus-visible:ring-2 focus-visible:outline-none"
                >
                    <Logo tone="on-ink" title={null} className="h-6" />
                </AppLink>
            </div>

            <nav
                aria-label={t('shell.mainNav')}
                className="flex flex-1 flex-col gap-1 px-3"
            >
                {WORK.map((item) => (
                    <NavLink
                        key={item.href}
                        item={item}
                        active={item.href === activeHref}
                        onNavigate={onNavigate}
                    />
                ))}
                <div
                    className="bg-sidebar-border my-3 h-px"
                    role="presentation"
                />
                {ADMIN.map((item) => (
                    <NavLink
                        key={item.href}
                        item={item}
                        active={item.href === activeHref}
                        onNavigate={onNavigate}
                    />
                ))}
            </nav>

            <div className="border-sidebar-border m-3 space-y-2 border-t pt-3">
                <p
                    className="truncate px-3 text-sm"
                    title={session?.user.email}
                >
                    {session?.user.email}
                </p>
                <button
                    type="button"
                    onClick={() => void signOut()}
                    className="text-sidebar-foreground/70 hover:text-sidebar-accent-foreground hover:bg-sidebar-accent/60 h-9 w-full rounded-md px-3 text-left text-sm transition-colors"
                >
                    {t('shell.signOut')}
                </button>
            </div>
        </div>
    )
}
