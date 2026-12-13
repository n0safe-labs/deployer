'use client'

import { Building2, ChevronsUpDown, List, Plus, Settings } from 'lucide-react'
import { useRouter } from 'next/navigation'

import type { OrganizationSummary } from '@deployer/bff-contracts/modules/organizations'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@deployer/ui/dashboard'

import { organizationRoleLabel } from '@/domains/organizations/format'
import {
    useOrganizationsContext,
    useSwitchOrganization,
} from '@/domains/organizations/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { useSession } from '@/lib/auth'
import { cn } from '@/lib/style/utils'
import { Organizations, OrganizationsSettings } from '@/routes'

/** The shell chip's surface: the same rule, radius and text size as `ConsoleNodeChip`. */
const SHELL =
    'border-border bg-card text-muted-foreground inline-flex max-w-48 min-w-0 items-center gap-1.5 overflow-hidden rounded-md border px-2 py-1 text-xs'

/**
 * The active organization, and the one control that changes it.
 *
 * Switching is a tenant change, not a preference: the switch procedure names the new active
 * organization, the hook writes the `deployer.organization` cookie and clears the query cache,
 * and this component refreshes the route so every visible read runs under the new cookie. The old
 * organization's projects and services must never be shown as the new tenant's data.
 *
 * The menu is capability-aware from the server's context: organization settings appear only when
 * `canManage`. Creating an organization has no capability in the contract — identity remains the
 * authority on every create — so the action is offered to every signed-in caller.
 */
export function OrganizationSwitcher({ className }: { className?: string }) {
    const router = useRouter()
    const { data: session } = useSession()
    const context = useOrganizationsContext({ enabled: session != null })
    const switching = useSwitchOrganization(() => {
        // The cache was cleared by the hook; re-render the route against the new tenant cookie.
        router.refresh()
    })

    const data = context.data
    const active =
        data?.activeOrganizationId == null
            ? null
            : (data.organizations.find(
                  (organization) =>
                      organization.id === data.activeOrganizationId
              ) ?? null)
    const canManage = data?.capabilities.canManage ?? false
    const signedIn = session != null

    function switchTo(organization: OrganizationSummary) {
        if (organization.id === active?.id) return
        switching.mutate({
            params: { organizationId: organization.id },
            query: undefined,
            body: undefined,
            headers: undefined,
        })
    }

    const chip = (
        <>
            <Building2 aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
                {active?.name ?? 'Organization'}
            </span>
            <ChevronsUpDown aria-hidden className="ml-auto size-3.5 shrink-0" />
        </>
    )

    // Before the context answers there are no rows to offer; the chip still names the surface.
    if (data === undefined) {
        return <span className={cn(SHELL, className)}>{chip}</span>
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    aria-label={`Switch organization. Current: ${active?.name ?? 'none'}`}
                    className={cn(
                        SHELL,
                        'hover:bg-muted hover:text-foreground focus-visible:ring-primary transition-colors focus-visible:ring-2 focus-visible:outline-none',
                        className
                    )}
                >
                    {chip}
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>Organizations</DropdownMenuLabel>
                {data.organizations.length === 0 ? (
                    <p className="text-muted-foreground px-2 py-2 text-sm">
                        You do not belong to an organization yet.
                    </p>
                ) : (
                    <DropdownMenuRadioGroup value={active?.id ?? ''}>
                        {data.organizations.map((organization) => (
                            <DropdownMenuRadioItem
                                key={organization.id}
                                value={organization.id}
                                disabled={switching.pending}
                                onSelect={() => {
                                    switchTo(organization)
                                }}
                            >
                                <span className="min-w-0 flex-1 truncate">
                                    {organization.name}
                                </span>
                                <span className="text-muted-foreground text-xs">
                                    {organizationRoleLabel(organization.role)}
                                </span>
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                    <AppLink href={Organizations()}>
                        <List aria-hidden />
                        All organizations
                    </AppLink>
                </DropdownMenuItem>
                {signedIn ? (
                    <DropdownMenuItem asChild>
                        <AppLink
                            href={Organizations(undefined, { create: true })}
                        >
                            <Plus aria-hidden />
                            Create organization
                        </AppLink>
                    </DropdownMenuItem>
                ) : null}
                {canManage ? (
                    <DropdownMenuItem asChild>
                        <AppLink href={OrganizationsSettings()}>
                            <Settings aria-hidden />
                            Organization settings
                        </AppLink>
                    </DropdownMenuItem>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
