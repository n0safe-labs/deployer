'use client'

import { AlertTriangle, Check, Copy } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { ExpiryBadge } from '@/components/dashboard/expiry-badge'

import { SecretReveal } from './secret-reveal'

/** The credentials the API can never answer with again (`N3`). */
export type CopyOnceKind =
    | 'api-key'
    | 'invitation'
    | 'temporary-password'
    | 'join-token'
    | 'recovery-codes'
    | 'totp-uri'

const TITLES: Record<CopyOnceKind, string> = {
    'api-key': 'New API key',
    invitation: 'New invitation link',
    'temporary-password': 'Temporary password',
    'join-token': 'Node join token',
    'recovery-codes': 'Recovery codes',
    'totp-uri': 'Authenticator setup URI',
}

/**
 * What stops working when the dialog closes. This is the sentence rule 1 asks
 * for: the operator must know the value is not recoverable before dismissing it,
 * not after the next support request.
 */
const DISCARDS: Record<CopyOnceKind, string> = {
    'api-key':
        'The server keeps only a digest, so closing this discards the only copy. Anything that needed the key must mint a new one.',
    invitation:
        'The token is never listed again, so closing this discards the only copy. Re-send the invitation to mint a new link; the link you had keeps working until it expires or is revoked.',
    'temporary-password':
        'The password is stored hashed, so closing this discards the only copy. Set it again if it is lost.',
    'join-token':
        'The token is single use and never listed, so closing this discards it. Issue another if the node has not joined.',
    'recovery-codes':
        'These are the way back in when the second factor is lost, so closing discards the only display. Regenerate them to see a new set.',
    'totp-uri':
        'The setup URI is the only way into the authenticator app, so closing discards it. Enrol again to see a new one.',
}

export interface CopyOnceDialogProps {
    readonly open?: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly kind: CopyOnceKind
    /** What the value is for, named: the invited address, the key's name, the node. */
    readonly subject: string
    /** The value itself. It is never rendered unmasked without a step-up. */
    readonly value: string
    /** Leading characters kept legible while masked, for recognition. */
    readonly preview?: number
    readonly expiresAt?: string | number | Date | null
}

type CopyState = 'idle' | 'copied' | 'failed'

/**
 * The one place a show-once credential is displayed (`N3`, defects D2/D6/D7).
 *
 * Masked on open, `Reveal` goes through {@link SecretReveal}'s passkey step-up,
 * `Copy` is the primary action and reports success or failure (the Clipboard
 * API rejects on insecure origins, which is a real case), and the expiry is a
 * live countdown rather than a sentence. The dialog never re-renders the value
 * after it closes: the content unmounts with the dialog, so the next open is a
 * fresh mask.
 */
export function CopyOnceDialog({
    open = true,
    onOpenChange,
    kind,
    subject,
    value,
    preview = 8,
    expiresAt = null,
}: CopyOnceDialogProps) {
    const [copyState, setCopyState] = useState<CopyState>('idle')

    const close = () => {
        setCopyState('idle')
        onOpenChange(false)
    }

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(value)
            setCopyState('copied')
        } catch {
            setCopyState('failed')
        }
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{TITLES[kind]}</DialogTitle>
                    <DialogDescription>
                        For{' '}
                        <span className="text-foreground font-medium">
                            {subject}
                        </span>
                        . This value is shown once.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-3">
                    <SecretReveal
                        value={value}
                        label={TITLES[kind]}
                        preview={preview}
                        className="border-border/60 rounded-md border px-3 py-2"
                    />

                    {expiresAt === null ? null : (
                        <p className="text-muted-foreground text-xs">
                            <ExpiryBadge at={expiresAt} /> — after that the
                            value stops being accepted.
                        </p>
                    )}

                    <p className="text-muted-foreground flex items-start gap-2 text-xs">
                        <AlertTriangle
                            aria-hidden
                            className="mt-0.5 size-3.5 shrink-0"
                        />
                        <span>{DISCARDS[kind]}</span>
                    </p>

                    {copyState === 'copied' ? (
                        <p
                            role="status"
                            className="text-muted-foreground flex items-center gap-1 text-xs"
                        >
                            <Check aria-hidden className="size-3.5" />
                            Copied to the clipboard.
                        </p>
                    ) : copyState === 'failed' ? (
                        <p role="alert" className="text-destructive text-xs">
                            The clipboard is unavailable on this page. Reveal
                            the value and copy it by hand.
                        </p>
                    ) : null}
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={close}>
                        Close
                    </Button>
                    <Button
                        autoFocus
                        onClick={() => {
                            void copy()
                        }}
                    >
                        <Copy aria-hidden className="mr-2 size-4" />
                        Copy
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
