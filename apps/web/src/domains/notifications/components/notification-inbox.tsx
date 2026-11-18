'use client'

import { Bell, BellOff, KeyRound } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Popover,
    PopoverContent,
    PopoverDescription,
    PopoverHeader,
    PopoverTitle,
    PopoverTrigger,
} from '@n0safe-labs/ui/components/shadcn/popover'

import { AuthDashboardOperationsDelivery } from '@/routes'

/**
 * The header bell (WEB-076), exported for the shell owner to mount.
 *
 * The attention inbox (`orpc.attention`) owns unread alerts; this bell is not
 * wired to it yet, so it shows no count rather than a fabricated one. Delivery
 * configuration is a real surface and is linked below.
 */
export function NotificationInbox() {
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    variant="outline"
                    size="icon"
                    aria-label="Notifications"
                >
                    <Bell aria-hidden className="size-4" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80">
                <PopoverHeader>
                    <PopoverTitle className="flex items-center gap-2">
                        <BellOff aria-hidden className="size-4" />
                        Not wired yet
                    </PopoverTitle>
                    <PopoverDescription>
                        Unread alerts belong to the attention inbox, which this
                        bell does not read. It shows no count rather than an
                        invented one.
                    </PopoverDescription>
                </PopoverHeader>
                <p className="text-muted-foreground text-xs">
                    Delivery channels and a real test send are under Operations
                    → Delivery.
                </p>
                <Button asChild size="sm" variant="outline">
                    <AuthDashboardOperationsDelivery.Link>
                        <KeyRound aria-hidden className="mr-1.5 size-4" />
                        Delivery
                    </AuthDashboardOperationsDelivery.Link>
                </Button>
            </PopoverContent>
        </Popover>
    )
}
