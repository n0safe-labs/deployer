import { groupHref } from '@/domains/tree/components/path-crumbs'
import type { SharedGroupRef } from '@/domains/tree/network/shared-ports'
import { AppLink } from '@/lib/nav/app-link'

/** A group as a path link; the owner group and an ancestor exposure both use it. */
export function GroupValue({ group }: { group: SharedGroupRef | null }) {
    if (group === null)
        return <span className="text-muted-foreground">No group</span>
    if (group.path === '') return <>{group.name}</>
    return (
        <AppLink
            href={groupHref(group.path)}
            className="font-mono text-xs break-all hover:underline"
        >
            {group.path}
        </AppLink>
    )
}
