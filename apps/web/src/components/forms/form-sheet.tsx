'use client'

import { useEffect, useState } from 'react'

import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetFooter,
    SheetHeader,
    SheetTitle,
} from '@n0safe-labs/ui/components/shadcn/sheet'

import { cn } from '@/lib/utils'

import { useDirtyGuard } from './use-dirty-guard'

import type { ReactNode } from 'react'

const MOBILE_QUERY = '(max-width: 767px)'

function useIsMobile() {
    const [mobile, setMobile] = useState(false)

    useEffect(() => {
        const query = window.matchMedia(MOBILE_QUERY)
        const sync = () => {
            setMobile(query.matches)
        }
        sync()
        query.addEventListener('change', sync)
        return () => {
            query.removeEventListener('change', sync)
        }
    }, [])

    return mobile
}

export interface FormSheetProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    /** One sentence: why this sheet exists and what it will change. */
    description: string
    /** Right on desktop, bottom on a phone. Defaults to that; pass to pin it. */
    side?: 'right' | 'bottom'
    /**
     * Unsaved changes. Pass `useDirtyGuard(...).isDirty`, or `guard` and let
     * this component compare the snapshots itself.
     */
    dirty?: boolean
    guard?: { initial: unknown; current: unknown }
    /** Esc, overlay or X while dirty: called instead of closing. Render the discard prompt. */
    onDiscard?: () => void
    /** A submitted mutation: every close path and the X are blocked. */
    pending?: boolean
    /** Sticky actions. A submit button joins the form with `form="<id>"`. */
    footer?: ReactNode
    children: ReactNode
    className?: string
}

/**
 * Forms live in a sheet, not a dialog. 480 px from the right on desktop,
 * full-width from the bottom below 768 px, one scrolling body between a fixed
 * header and footer. Focus lands on the first field.
 */
export function FormSheet(props: FormSheetProps) {
    const {
        open,
        onOpenChange,
        title,
        description,
        side,
        dirty = false,
        guard,
        onDiscard,
        pending = false,
        footer,
        children,
        className,
    } = props

    const isMobile = useIsMobile()
    const guardState = useDirtyGuard(guard?.initial, guard?.current)
    const hasChanges = dirty || guardState.isDirty

    function requestClose() {
        if (pending) return
        if (hasChanges && onDiscard) {
            onDiscard()
            return
        }
        onOpenChange(false)
    }

    return (
        <Sheet
            open={open}
            onOpenChange={(next) => {
                if (next) onOpenChange(true)
                else requestClose()
            }}
        >
            <SheetContent
                side={side ?? (isMobile ? 'bottom' : 'right')}
                showCloseButton={!pending}
                className={cn(
                    'data-[side=right]:sm:w-[30rem] data-[side=right]:sm:max-w-[30rem]',
                    className
                )}
            >
                <SheetHeader className="border-b pr-12">
                    <SheetTitle>{title}</SheetTitle>
                    <SheetDescription>{description}</SheetDescription>
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
                    {children}
                </div>
                {footer === undefined ? null : (
                    <SheetFooter className="border-t">{footer}</SheetFooter>
                )}
            </SheetContent>
        </Sheet>
    )
}
