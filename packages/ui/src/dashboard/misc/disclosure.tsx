'use client'

import { ChevronDown } from 'lucide-react'
import { Accordion as AccordionPrimitive, Collapsible } from 'radix-ui'

import { cn } from '../lib/cn'

import type { ReactNode } from 'react'

const TRIGGER =
    'group flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-start text-sm font-medium hover:bg-muted'

/** One show/hide section. Closed by default; the trigger is a real button with `aria-expanded`. */
export function Disclosure({
    title,
    meta,
    defaultOpen = false,
    open,
    onOpenChange,
    className,
    children,
}: {
    title: ReactNode
    /** Quiet text beside the title, e.g. a count. */
    meta?: ReactNode
    defaultOpen?: boolean
    open?: boolean
    onOpenChange?: (open: boolean) => void
    className?: string
    children: ReactNode
}) {
    return (
        <Collapsible.Root
            defaultOpen={defaultOpen}
            open={open}
            onOpenChange={onOpenChange}
            className={cn('border-border bg-card rounded-lg border', className)}
        >
            <Collapsible.Trigger className={TRIGGER}>
                <span className="flex items-baseline gap-2">
                    {title}
                    {meta ? (
                        <span className="text-muted-foreground font-normal">
                            {meta}
                        </span>
                    ) : null}
                </span>
                <ChevronDown
                    aria-hidden
                    className="text-muted-foreground size-4 shrink-0 group-data-[state=open]:rotate-180"
                />
            </Collapsible.Trigger>
            <Collapsible.Content className="border-border border-t px-4 py-3">
                {children}
            </Collapsible.Content>
        </Collapsible.Root>
    )
}

export interface AccordionItem {
    value: string
    title: ReactNode
    content: ReactNode
}

/**
 * Several sections where opening one closes the others (`type="single"`, the default) or each
 * opens on its own (`type="multiple"`).
 */
export function Accordion({
    items,
    type = 'single',
    defaultValue,
    className,
}: {
    items: readonly AccordionItem[]
    type?: 'single' | 'multiple'
    /** The value(s) open at first. */
    defaultValue?: string
    className?: string
}) {
    const rows = items.map((item) => (
        <AccordionPrimitive.Item
            key={item.value}
            value={item.value}
            className="border-border border-b last:border-b-0"
        >
            <AccordionPrimitive.Header className="m-0">
                <AccordionPrimitive.Trigger className={TRIGGER}>
                    {item.title}
                    <ChevronDown
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0 group-data-[state=open]:rotate-180"
                    />
                </AccordionPrimitive.Trigger>
            </AccordionPrimitive.Header>
            <AccordionPrimitive.Content className="px-4 pb-3">
                {item.content}
            </AccordionPrimitive.Content>
        </AccordionPrimitive.Item>
    ))
    const classes = cn('border-border bg-card rounded-lg border', className)
    return type === 'single' ? (
        <AccordionPrimitive.Root
            type="single"
            collapsible
            defaultValue={defaultValue}
            className={classes}
        >
            {rows}
        </AccordionPrimitive.Root>
    ) : (
        <AccordionPrimitive.Root
            type="multiple"
            defaultValue={defaultValue ? [defaultValue] : undefined}
            className={classes}
        >
            {rows}
        </AccordionPrimitive.Root>
    )
}
