'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import {
    inertSetting,
    NOT_ENFORCED_LABEL,
    type InertSettingId,
} from '@/domains/project/inert-settings'

/** The badge every stored-but-inert control carries; the tooltip names the missing consumer. */
export function InertSettingBadge({ id }: { id: InertSettingId }) {
    const setting = inertSetting(id)
    return (
        <Badge
            variant="outline"
            className="text-muted-foreground shrink-0 border-dashed text-[10px] font-normal"
            title={setting.reason}
        >
            {NOT_ENFORCED_LABEL}
        </Badge>
    )
}
