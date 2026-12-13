import { ChevronRight, MoreHorizontal } from 'lucide-react'

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
    type Crumb,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Groups, GroupsPath, ServicesServiceId } from '@/routes'

import { ancestorChain, pathOfGroup } from '../core/path'

import type { Route } from 'next'

import type { GroupNode, ServiceNode, TreeState } from '../core/types'

export function groupHref(path: string): Route {
    return GroupsPath({
        path: path.split('/').filter((part) => part !== ''),
    })
}

/** The top-level group (a real project) nearest above a group, when there is one. */
export function realProjectOf(
    state: TreeState,
    groupId: string
): GroupNode | undefined {
    return [...ancestorChain(state, groupId)]
        .reverse()
        .find((entry) => entry.projectId !== null)
}

/** The service page when the service sits under a real project, otherwise its preview page. */
export function serviceHref(_state: TreeState, service: ServiceNode): Route {
    return ServicesServiceId({ serviceId: service.id })
}

/** How many levels show before the middle ones fold into a menu. */
const MAX_SHOWN = 4

/**
 * `Groups / northwind / storefront`, each part a link except the current one. Past four levels the
 * middle ones fold into an "N more levels" menu, keeping the first and the last two in view.
 */
export function PathCrumbs({
    state,
    groupId,
    leaf,
}: {
    state: TreeState
    groupId: string
    leaf?: string
}) {
    const chain = ancestorChain(state, groupId)
    const items: Crumb[] = [{ label: 'Groups', href: Groups() }]
    chain.forEach((group, index) => {
        const isLast = index === chain.length - 1 && leaf === undefined
        items.push(
            isLast
                ? { label: group.name }
                : {
                      label: group.name,
                      href: groupHref(pathOfGroup(state, group.id)),
                  }
        )
    })
    if (leaf !== undefined) items.push({ label: leaf })

    const folded = items.length > MAX_SHOWN
    const head = folded ? items.slice(0, 1) : items
    const hidden = folded ? items.slice(1, items.length - 2) : []
    const tail = folded ? items.slice(items.length - 2) : []

    const render = (item: Crumb, last: boolean) =>
        item.href !== undefined && !last ? (
            <AppLink
                href={item.href}
                className="hover:text-foreground rounded-md underline-offset-2 hover:underline"
            >
                {item.label}
            </AppLink>
        ) : (
            <span
                aria-current={last ? 'page' : undefined}
                className={last ? 'text-foreground' : undefined}
            >
                {item.label}
            </span>
        )

    const sep = <ChevronRight aria-hidden className="size-4 shrink-0" />
    return (
        <nav aria-label="Breadcrumb">
            <ol className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-sm">
                {head.map((item, index) => (
                    <li
                        key={`h-${String(index)}`}
                        className="flex items-center gap-1.5"
                    >
                        {render(item, !folded && index === items.length - 1)}
                        {folded || index < items.length - 1 ? sep : null}
                    </li>
                ))}
                {folded ? (
                    <li className="flex items-center gap-1.5">
                        <DropdownMenu>
                            <DropdownMenuTrigger
                                aria-label={`Show ${String(hidden.length)} more ${hidden.length === 1 ? 'level' : 'levels'}`}
                                className="hover:bg-muted hover:text-foreground grid size-7 place-items-center rounded-md"
                            >
                                <MoreHorizontal
                                    aria-hidden
                                    className="size-4"
                                />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start">
                                {hidden.map((item) => (
                                    <DropdownMenuItem
                                        key={item.label + (item.href ?? '')}
                                        asChild
                                    >
                                        <AppLink href={item.href ?? '#'}>
                                            {item.label}
                                        </AppLink>
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                        {sep}
                    </li>
                ) : null}
                {tail.map((item, index) => (
                    <li
                        key={`t-${String(index)}`}
                        className="flex items-center gap-1.5"
                    >
                        {render(item, index === tail.length - 1)}
                        {index < tail.length - 1 ? sep : null}
                    </li>
                ))}
            </ol>
        </nav>
    )
}
