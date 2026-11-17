'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { ChannelDialog } from './channel-dialog'

/** The header's "Add channel" action owns the create-dialog state. */
export function UseChannelDialog() {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button
                onClick={() => {
                    setOpen(true)
                }}
            >
                <Plus className="mr-2 size-4" />
                Add channel
            </Button>
            {open ? (
                <ChannelDialog
                    onClose={() => {
                        setOpen(false)
                    }}
                />
            ) : null}
        </>
    )
}
