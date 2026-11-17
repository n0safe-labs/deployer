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

import { AuthDashboardSettingsNotifications } from '@/routes'

/**
 * The header bell (WEB-076), mounted by the notifications page.
 *
 * An inbox needs a read the API does not have: delivery attempts are recorded
 * (`notification_deliveries`) but no procedure exposes them, so there is no
 * unread count to show. The bell therefore renders an honest empty panel and
 * never a fabricated number. It is exported for the shell owner to mount in the
 * global header; see the roadmap for the contract gap (`OBS-025`/`WEB-076`).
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
                    <Bell className="size-4" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80">
                <PopoverHeader>
                    <PopoverTitle className="flex items-center gap-2">
                        <BellOff className="size-4" />
                        No inbox yet
                    </PopoverTitle>
                    <PopoverDescription>
                        The API records each delivery attempt but exposes no read
                        procedure, so unread alerts cannot be listed here. That is
                        a backend gap, not an empty mailbox.
                    </PopoverDescription>
                </PopoverHeader>
                <p className="text-muted-foreground text-xs">
                    What does exist: channel configuration and a real test send
                    under Settings → Notifications.
                </p>
                <Button asChild size="sm" variant="outline">
                    <AuthDashboardSettingsNotifications.Link>
                        <KeyRound className="mr-1.5 size-3.5" />
                        Notification settings
                    </AuthDashboardSettingsNotifications.Link>
                </Button>
            </PopoverContent>
        </Popover>
    )
}
