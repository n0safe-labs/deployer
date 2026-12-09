'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    Checkbox,
    CodeBlock,
    Dialog,
    DialogContent,
    InlineAlert,
} from '@deployer/ui/dashboard'

/**
 * A secret the server will never show again (an invitation link, an API key). It is held in the
 * page only while this dialog is open; closing it discards it.
 *
 * Unlike an ordinary dialog this one cannot be dismissed with Escape, an outside click or the
 * corner X. The person must acknowledge that they copied it and press Done: a modal that closes
 * on a stray click would destroy the only copy of a credential.
 */
export function SecretDialog({
    open,
    onClose,
    title,
    description,
    label,
    value,
}: {
    open: boolean
    onClose: () => void
    title: string
    description: string
    label: string
    value: string
}) {
    const [acknowledged, setAcknowledged] = useState(false)

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- a fresh secret must not inherit the previous acknowledgement
        if (open) setAcknowledged(false)
    }, [open, value])

    return (
        <Dialog open={open} onOpenChange={() => undefined}>
            <DialogContent
                title={title}
                description={description}
                size="lg"
                // Hides the standard corner close: Done is the only exit.
                className="[&>button[aria-label='Close']]:hidden"
                onEscapeKeyDown={(event) => {
                    event.preventDefault()
                }}
                onPointerDownOutside={(event) => {
                    event.preventDefault()
                }}
                onInteractOutside={(event) => {
                    event.preventDefault()
                }}
                footer={
                    <Button
                        variant="primary"
                        disabled={!acknowledged}
                        onClick={onClose}
                    >
                        Done
                    </Button>
                }
            >
                <div className="space-y-4">
                    <InlineAlert tone="warn" title="Copy it now">
                        It is shown once. The platform keeps only a digest and
                        cannot show it again.
                    </InlineAlert>
                    <CodeBlock code={value} label={label} wrap />
                    <Checkbox
                        checked={acknowledged}
                        onCheckedChange={setAcknowledged}
                        label="I have copied it somewhere safe"
                    />
                </div>
            </DialogContent>
        </Dialog>
    )
}
