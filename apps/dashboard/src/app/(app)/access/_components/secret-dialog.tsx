'use client'

import {
    Button,
    CodeBlock,
    Dialog,
    DialogClose,
    DialogContent,
    InlineAlert,
} from '@deployer/ui/dashboard'

/**
 * A secret the server will never show again (an invitation link, an API key). It is held in the
 * page only while this dialog is open; closing it discards it.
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
    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <DialogContent
                title={title}
                description={description}
                size="lg"
                footer={
                    <DialogClose asChild>
                        <Button variant="primary">Done</Button>
                    </DialogClose>
                }
            >
                <div className="space-y-3">
                    <InlineAlert tone="warn" title="Copy it now">
                        It is shown once. The platform keeps only a digest and cannot
                        show it again.
                    </InlineAlert>
                    <CodeBlock code={value} label={label} wrap />
                </div>
            </DialogContent>
        </Dialog>
    )
}
