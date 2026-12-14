'use client'

import { Dialog as SheetPrimitive } from 'radix-ui'

import { InlineAlert } from '../feedback/inline-alert'
import { Button } from '../input/button'
import { cn } from '../lib/cn'

import {
    CloseCorner,
    OVERLAY_CLASS,
    OverlayHeader,
    SURFACE_CLASS,
} from './dialog'

import type { ComponentProps, ReactNode, SyntheticEvent } from 'react'

const WIDTH = {
    sm: 'sm:max-w-sm',
    md: 'sm:max-w-md',
    lg: 'sm:max-w-xl',
    /** For a sheet that holds a list beside a form. */
    xl: 'sm:max-w-4xl',
} as const

export type SheetSize = keyof typeof WIDTH

/**
 * Which inline edge a sheet sticks to. Logical, so it mirrors under `dir="rtl"`:
 * `end` is right in LTR and left in RTL (the historical default), `start` is the other edge.
 *
 * `@deprecated` `left`/`right` are kept as aliases (`left` → `start`, `right` → `end`) so
 * existing callers do not break; new code should pass `start`/`end`. A caller that truly
 * wants a physical edge even in RTL can override with `className` (`left-0`/`right-0`).
 */
export type SheetSide = 'start' | 'end' | 'left' | 'right'

/** Canonical logical side for a {@link SheetSide} (deprecated aliases included). Exported for tests/callers. */
export function normalizeSheetSide(
    side: SheetSide | null | undefined
): 'start' | 'end' {
    return side === 'start' || side === 'left' ? 'start' : 'end'
}

/**
 * Classes per logical side: inset-inline positioning, no border on the flush edge, and a
 * slide that enters from that edge in either direction (the `rtl:` pair flips the physical
 * `tailwindcss-animate` slide). Exported so the RTL contract is assertable without a portal.
 */
export const SHEET_SIDE_CLASS = {
    start: 'data-[state=open]:animate-in data-[state=open]:slide-in-from-left rtl:data-[state=open]:slide-in-from-right data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left rtl:data-[state=closed]:slide-out-to-right start-0 border-s-0',
    end: 'data-[state=open]:animate-in data-[state=open]:slide-in-from-right rtl:data-[state=open]:slide-in-from-left data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right rtl:data-[state=closed]:slide-out-to-left end-0 border-e-0',
} as const satisfies Record<'start' | 'end', string>

/** Open state is controlled: `<Sheet open={open} onOpenChange={setOpen}>`. */
export const Sheet = SheetPrimitive.Root
export const SheetTrigger = SheetPrimitive.Trigger
export const SheetClose = SheetPrimitive.Close

/**
 * A panel that slides in from the `end` edge (right in LTR, left in RTL), over the page.
 * Full width at phone size. Pass `side="start"` for the opposite edge. Use it for
 * forms and for detail that should not lose the list behind it. With `onSubmit` the body and
 * footer become one `<form>` (so Enter submits); see `FormSheet` for the ready-made version.
 */
export function SheetContent({
    title,
    description,
    hideTitle,
    footer,
    size = 'md',
    side = 'end',
    onSubmit,
    className,
    children,
    ...props
}: Omit<ComponentProps<typeof SheetPrimitive.Content>, 'title' | 'onSubmit'> & {
    title: string
    description?: ReactNode
    hideTitle?: boolean
    footer?: ReactNode
    size?: SheetSize
    /** Logical edge; `left`/`right` are deprecated aliases for `start`/`end`. Default `end`. */
    side?: SheetSide
    onSubmit?: (event: SyntheticEvent<HTMLFormElement>) => void
}) {
    const resolvedSide = normalizeSheetSide(side)
    const body = (
        <>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                {children}
            </div>
            {footer ? (
                <div className="border-border flex flex-col-reverse gap-2 border-t px-6 py-4 sm:flex-row sm:justify-end">
                    {footer}
                </div>
            ) : null}
        </>
    )
    return (
        <SheetPrimitive.Portal>
            <SheetPrimitive.Overlay className={OVERLAY_CLASS} />
            <SheetPrimitive.Content
                {...(description ? {} : { 'aria-describedby': undefined })}
                {...props}
                className={cn(
                    SURFACE_CLASS,
                    'fixed inset-y-0 z-50 flex w-full flex-col border-y-0 duration-200',
                    SHEET_SIDE_CLASS[resolvedSide],
                    WIDTH[size],
                    className
                )}
            >
                <OverlayHeader
                    title={title}
                    description={description}
                    hideTitle={hideTitle}
                    Title={SheetPrimitive.Title}
                    Description={SheetPrimitive.Description}
                />
                {onSubmit ? (
                    <form
                        noValidate
                        onSubmit={onSubmit}
                        className="flex min-h-0 flex-1 flex-col"
                    >
                        {body}
                    </form>
                ) : (
                    body
                )}
                <CloseCorner />
            </SheetPrimitive.Content>
        </SheetPrimitive.Portal>
    )
}

/**
 * The form-in-a-sheet: title, fields, and a footer with "Cancel" and the submit verb. Forms live
 * in sheets, not modals.
 *
 * - `onSubmit` is the form handler: pass `form.submit(save)` from `useFormState`.
 * - `pending` shows the spinner on the submit button and blocks closing mid-request.
 * - `error` is a form-level failure ("Couldn't create project: name already taken"). Field errors
 *   go on the `Field`s.
 * - `submitLabel` is the verb ("Create project"), never "Submit" or "OK".
 *
 * Closing (Cancel, the X, Escape) calls `onOpenChange(false)`; reset the form state there.
 *
 * ```tsx
 * <FormSheet open={open} onOpenChange={setOpen} title="New project" submitLabel="Create project"
 *   onSubmit={form.submit(create)} pending={mutation.isPending}>
 *   <Field label="Name" error={form.error('name')} required><TextInput {...form.bind('name')} /></Field>
 * </FormSheet>
 * ```
 */
export function FormSheet({
    open,
    onOpenChange,
    title,
    description,
    submitLabel,
    onSubmit,
    pending = false,
    submitDisabled = false,
    error,
    size = 'md',
    side = 'end',
    children,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    description?: ReactNode
    submitLabel: string
    onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void
    pending?: boolean
    submitDisabled?: boolean
    error?: string | undefined
    size?: SheetSize
    /** Logical edge (see `SheetContent`); `left`/`right` are deprecated aliases. Default `end`. */
    side?: SheetSide
    children: ReactNode
}) {
    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (!next && pending) return
                onOpenChange(next)
            }}
        >
            <SheetContent
                title={title}
                description={description}
                size={size}
                side={side}
                onSubmit={onSubmit}
                footer={
                    <>
                        <Button
                            disabled={pending}
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            loading={pending}
                            disabled={submitDisabled}
                        >
                            {submitLabel}
                        </Button>
                    </>
                }
            >
                {/* 16px between fields. Sheets that group their fields in their own wrapper use the same
                    `space-y-4`, so a form looks the same whether or not it wraps. */}
                <div className="space-y-4">
                    {children}
                    {error ? (
                        <InlineAlert tone="danger" title="Couldn’t save">
                            {error}
                        </InlineAlert>
                    ) : null}
                </div>
            </SheetContent>
        </Sheet>
    )
}
