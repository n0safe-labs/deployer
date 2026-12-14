'use client'

import { X } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'

import { cn } from '../lib/cn'

import type { ComponentProps, ReactNode } from 'react'

/**
 * The dim layer behind every overlay. It uses the rail's ink token, so it darkens the page in
 * both themes (a `foreground`-based scrim would lighten it in dark mode).
 */
export const OVERLAY_CLASS =
    'fixed inset-0 z-50 bg-sidebar/60 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 duration-150'

/** The surface shared by dialogs and sheets: popover paper, a rule, one radius, no shadow. */
export const SURFACE_CLASS =
    'bg-popover text-popover-foreground border-border border outline-none'

const SIZE = {
    sm: 'max-w-sm',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
} as const

export type DialogSize = keyof typeof SIZE

/** Open state is controlled: `<Dialog open={open} onOpenChange={setOpen}>`. */
export const Dialog = DialogPrimitive.Root
/** Optional: wraps the element that opens the dialog (use `asChild`). */
export const DialogTrigger = DialogPrimitive.Trigger
/** Wrap a button to make it close the dialog. */
export const DialogClose = DialogPrimitive.Close

/** Title block shared by dialogs and sheets. */
export function OverlayHeader({
    title,
    description,
    hideTitle = false,
    Title,
    Description,
}: {
    title: string
    description?: ReactNode
    hideTitle?: boolean
    Title: typeof DialogPrimitive.Title
    Description: typeof DialogPrimitive.Description
}) {
    return (
        <div
            className={cn(
                'border-border space-y-1 border-b py-4 pe-14 ps-6',
                hideTitle && 'sr-only'
            )}
        >
            <Title className="font-display text-xl leading-7 font-semibold">
                {title}
            </Title>
            {description ? (
                <Description className="text-muted-foreground">
                    {description}
                </Description>
            ) : null}
        </div>
    )
}

export function CloseCorner({ label = 'Close' }: { label?: string }) {
    return (
        <DialogPrimitive.Close
            aria-label={label}
            className="text-muted-foreground hover:bg-muted hover:text-foreground absolute top-3 end-3 grid size-9 place-items-center rounded-lg"
        >
            <X aria-hidden className="size-4" />
        </DialogPrimitive.Close>
    )
}

/**
 * A centred modal for a short decision or a small piece of information. FORMS BELONG IN A
 * `FormSheet`, not here; destructive decisions use `ConfirmDialog`.
 *
 * `title` is required (it names the dialog for screen readers); `hideTitle` keeps it for assistive
 * tech only. Focus is trapped, Escape and the close button dismiss, focus returns to the trigger.
 *
 * ```tsx
 * <Dialog open={open} onOpenChange={setOpen}>
 *   <DialogContent title="Release notes" footer={<DialogClose asChild><Button>Close</Button></DialogClose>}>…</DialogContent>
 * </Dialog>
 * ```
 */
export function DialogContent({
    title,
    description,
    hideTitle,
    footer,
    size = 'md',
    className,
    children,
    ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Content>, 'title'> & {
    title: string
    description?: ReactNode
    hideTitle?: boolean
    /** Buttons, end-aligned; stacked with the primary on top at phone width. */
    footer?: ReactNode
    size?: DialogSize
}) {
    return (
        <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className={OVERLAY_CLASS} />
            <DialogPrimitive.Content
                {...(description ? {} : { 'aria-describedby': undefined })}
                {...props}
                className={cn(
                    SURFACE_CLASS,
                    /* Centred: physical left-1/2 + -translate-x-1/2 is symmetric in both writing directions, so it must not mirror like a start-anchored offset. */
                    'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg duration-150',
                    SIZE[size],
                    className
                )}
            >
                <OverlayHeader
                    title={title}
                    description={description}
                    hideTitle={hideTitle}
                    Title={DialogPrimitive.Title}
                    Description={DialogPrimitive.Description}
                />
                <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                    {children}
                </div>
                {footer ? (
                    <div className="border-border flex flex-col-reverse gap-2 border-t px-6 py-4 sm:flex-row sm:justify-end">
                        {footer}
                    </div>
                ) : null}
                <CloseCorner />
            </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
    )
}
