'use client'

import { Check, MoreHorizontal } from 'lucide-react'
import { DropdownMenu as MenuPrimitive } from 'radix-ui'
import { Fragment, type ComponentProps, type ReactNode } from 'react'

import { IconButton } from '../input/icon-button'
import { cn } from '../lib/cn'
import { DefaultLink } from '../lib/default-link'

import type { LinkComponent } from '../lib/types'

/** Keyboard (Radix): Enter/Space/ArrowDown opens, arrows move, type-ahead, Escape closes. */
export const DropdownMenu = MenuPrimitive.Root
export const DropdownMenuTrigger = MenuPrimitive.Trigger
export const DropdownMenuRadioGroup = MenuPrimitive.RadioGroup
export const DropdownMenuGroup = MenuPrimitive.Group

const ITEM =
    'data-[highlighted]:bg-muted relative flex min-h-9 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0'

export function DropdownMenuContent({
    className,
    align = 'end',
    sideOffset = 4,
    ...props
}: ComponentProps<typeof MenuPrimitive.Content>) {
    return (
        <MenuPrimitive.Portal>
            <MenuPrimitive.Content
                align={align}
                sideOffset={sideOffset}
                collisionPadding={8}
                className={cn(
                    'bg-popover text-popover-foreground border-border data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 z-[60] max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-44 overflow-y-auto rounded-lg border p-1',
                    className
                )}
                {...props}
            />
        </MenuPrimitive.Portal>
    )
}

export function DropdownMenuItem({
    className,
    tone = 'default',
    ...props
}: ComponentProps<typeof MenuPrimitive.Item> & {
    tone?: 'default' | 'danger'
}) {
    return (
        <MenuPrimitive.Item
            className={cn(
                ITEM,
                tone === 'danger' &&
                    'text-fault data-[highlighted]:bg-fault-soft',
                className
            )}
            {...props}
        />
    )
}

export function DropdownMenuCheckboxItem({
    className,
    children,
    ...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
    return (
        <MenuPrimitive.CheckboxItem
            className={cn(ITEM, 'ps-8', className)}
            {...props}
        >
            <span className="absolute start-2 grid size-4 place-items-center">
                <MenuPrimitive.ItemIndicator>
                    <Check aria-hidden />
                </MenuPrimitive.ItemIndicator>
            </span>
            {children}
        </MenuPrimitive.CheckboxItem>
    )
}

export function DropdownMenuRadioItem({
    className,
    children,
    ...props
}: ComponentProps<typeof MenuPrimitive.RadioItem>) {
    return (
        <MenuPrimitive.RadioItem
            className={cn(ITEM, 'ps-8', className)}
            {...props}
        >
            <span className="absolute start-2 grid size-4 place-items-center">
                <MenuPrimitive.ItemIndicator>
                    <Check aria-hidden />
                </MenuPrimitive.ItemIndicator>
            </span>
            {children}
        </MenuPrimitive.RadioItem>
    )
}

export function DropdownMenuLabel({
    className,
    ...props
}: ComponentProps<typeof MenuPrimitive.Label>) {
    return (
        <MenuPrimitive.Label
            className={cn(
                'text-muted-foreground px-2 py-1.5 text-sm',
                className
            )}
            {...props}
        />
    )
}

export function DropdownMenuSeparator({
    className,
    ...props
}: ComponentProps<typeof MenuPrimitive.Separator>) {
    return (
        <MenuPrimitive.Separator
            className={cn('bg-border -mx-1 my-1 h-px', className)}
            {...props}
        />
    )
}

export interface ActionMenuItem {
    label: string
    /** A click handler... */
    onSelect?: () => void
    /** ...or a destination (rendered with the `link` component). */
    href?: string
    icon?: ReactNode
    tone?: 'default' | 'danger'
    disabled?: boolean
    /** Draw a rule above this item (use before destructive items). */
    separatorBefore?: boolean
}

/**
 * The kebab menu at the end of a row or card: always the same icon, always the last column, so
 * "more actions" is where people expect it. Put the safest items first and destructive items last
 * behind a separator; destructive items should open a `ConfirmDialog`, not act at once.
 *
 * `label` names the trigger for screen readers: pass what the menu belongs to
 * ("Actions for api-gateway").
 */
export function ActionMenu({
    items,
    label = 'Actions',
    link: Link = DefaultLink,
    align = 'end',
    disabled = false,
}: {
    items: readonly ActionMenuItem[]
    label?: string
    link?: LinkComponent
    align?: 'start' | 'center' | 'end'
    disabled?: boolean
}) {
    if (items.length === 0) return null
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <IconButton
                    aria-label={label}
                    size="sm"
                    tooltip={false}
                    disabled={disabled}
                >
                    <MoreHorizontal aria-hidden />
                </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={align}>
                {items.map((item) => (
                    <Fragment key={item.label}>
                        {item.separatorBefore ? (
                            <DropdownMenuSeparator />
                        ) : null}
                        {item.href !== undefined ? (
                            <DropdownMenuItem
                                asChild
                                tone={item.tone}
                                disabled={item.disabled}
                            >
                                <Link href={item.href}>
                                    {item.icon}
                                    {item.label}
                                </Link>
                            </DropdownMenuItem>
                        ) : (
                            <DropdownMenuItem
                                tone={item.tone}
                                disabled={item.disabled}
                                onSelect={() => {
                                    item.onSelect?.()
                                }}
                            >
                                {item.icon}
                                {item.label}
                            </DropdownMenuItem>
                        )}
                    </Fragment>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
