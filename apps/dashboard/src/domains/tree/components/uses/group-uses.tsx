'use client'

import { Plug } from 'lucide-react'
import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'
import { useState } from 'react'

import {
    Button,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Sheet,
    SheetContent,
    SheetTrigger,
} from '@deployer/ui/dashboard'

import { useGroupUses } from './use-group-uses'
import { useIsPhone } from './use-is-phone'
import { UsesPanel } from './uses-panel'
import { UsesSummary } from './uses-summary'

const TITLE = 'What this group uses'

/**
 * The providers a group uses, as one control in its header: a button that says what is chosen
 * ("Cloudflare · Docker Hub · GitHub", or "Nothing chosen") and opens a popover, or a sheet on a
 * phone, where each kind of provider is chosen from what is connected and allowed.
 *
 * `onOpenSettings(section)` opens the group's Settings on that section. Without it the control
 * navigates to `?section=<section>` on the current page.
 */
export function GroupUses({
    groupId,
    onOpenSettings,
}: {
    groupId: string
    onOpenSettings?: (section: string) => void
}) {
    const uses = useGroupUses(groupId)
    const phone = useIsPhone()
    const router = useRouter()
    const pathname = usePathname()
    const [open, setOpen] = useState(false)

    const openSettings = (section: string) => {
        setOpen(false)
        // Runtime pathname from usePathname is an in-app route; query built dynamically, no builder covers arbitrary current pathname.
        if (onOpenSettings !== undefined) onOpenSettings(section)
        else
            router.push(
                `${pathname}?section=${encodeURIComponent(section)}` as Route
            )
    }

    const button = (
        <Button
            iconStart={<Plug aria-hidden />}
            className="max-w-full min-w-0 shrink sm:max-w-[22rem]"
        >
            <span className="font-medium">Uses</span>
            <span aria-hidden className="bg-border h-4 w-px shrink-0" />
            <UsesSummary uses={uses} />
        </Button>
    )

    if (phone) {
        return (
            <Sheet open={open} onOpenChange={setOpen}>
                <SheetTrigger asChild>{button}</SheetTrigger>
                <SheetContent
                    title={TITLE}
                    description="The providers this group and everything below it use."
                >
                    <UsesPanel
                        groupId={groupId}
                        heading={false}
                        onOpenSettings={openSettings}
                    />
                </SheetContent>
            </Sheet>
        )
    }
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
            <PopoverContent
                align="end"
                aria-label={TITLE}
                className="max-h-[min(80dvh,42rem)] w-[min(34rem,calc(100vw-1rem))] overflow-y-auto p-0"
            >
                <UsesPanel groupId={groupId} onOpenSettings={openSettings} />
            </PopoverContent>
        </Popover>
    )
}
