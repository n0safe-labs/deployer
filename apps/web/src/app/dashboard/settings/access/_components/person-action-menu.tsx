'use client'

import { MoreHorizontal } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import { can, type Permission } from '@deployer/auth/authz'
import type { User } from '@deployer/identity-contracts'

export type PersonAction =
    | 'role'
    | 'impersonate'
    | 'suspend'
    | 'password'
    | 'remove'

/**
 * The one `⋯` vocabulary for a person. Sessions and password are on the person
 * page; this menu is the platform-access verbs, in rising order of consequence,
 * with the destructive one last.
 *
 * The capability set and the self check arrive as props: a table of 20 rows
 * would otherwise mount 20 capability resolvers for one session. An action the
 * set does not contain is absent, not disabled — and the API refuses on its
 * own.
 */
export function PersonActionMenu({
    user,
    self,
    capabilities,
    onAction,
    label,
}: {
    user: User
    self: boolean
    capabilities: readonly Permission[]
    onAction: (action: PersonAction) => void
    /** Render a named button instead of the `⋯` (person page header). */
    label?: string
}) {
    const suspended = user.banned === true
    const items: { action: PersonAction; label: string }[] = []
    if (
        !self &&
        can(capabilities, 'user:set-role') &&
        can(capabilities, 'role:read')
    ) {
        items.push({ action: 'role', label: 'Change role' })
    }
    if (!self && can(capabilities, 'user:impersonate')) {
        items.push({ action: 'impersonate', label: 'Impersonate' })
    }
    if (
        !self &&
        (suspended
            ? can(capabilities, 'user:unban')
            : can(capabilities, 'user:ban'))
    ) {
        items.push({
            action: 'suspend',
            label: suspended ? 'Lift suspension' : 'Suspend',
        })
    }

    const canDelete = !self && can(capabilities, 'user:delete')
    if (items.length === 0 && !canDelete) return null

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    variant="ghost"
                    size={label === undefined ? 'icon' : 'sm'}
                    aria-label={`Actions for ${user.name}`}
                >
                    <MoreHorizontal className="size-4" aria-hidden />
                    {label}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
                {items.map((item) => (
                    <DropdownMenuItem
                        key={item.action}
                        onSelect={() => {
                            onAction(item.action)
                        }}
                    >
                        {item.label}
                    </DropdownMenuItem>
                ))}
                {canDelete ? (
                    <>
                        {items.length > 0 ? <DropdownMenuSeparator /> : null}
                        <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                                onAction('remove')
                            }}
                        >
                            Remove from platform
                        </DropdownMenuItem>
                    </>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
