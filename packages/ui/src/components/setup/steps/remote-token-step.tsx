'use client'

import { ClipboardPaste, KeyRound } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import {
    FormField,
    fieldIds,
} from '@deployer/ui/components/setup/form-field'
import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'

interface Props {
    initialToken: string
    onBack: () => void
    onContinue: (data: { token: string }) => void
}

/**
 * What can be wrong with a pasted token WITHOUT knowing its format: the checks
 * only catch the usual copy mistakes. The fleet is the one that decides whether a
 * token is valid, so a well-formed but wrong token is reported by the join step.
 */
function tokenProblem(raw: string): string | undefined {
    const value = raw.trim()
    if (value.length === 0) return undefined
    if (/\s/.test(value)) {
        return 'The token has a space or a line break in the middle. Copy it again as one piece.'
    }
    if (value.length < 20) {
        return 'This looks too short to be a join token. Check that you copied all of it.'
    }
    return undefined
}

/**
 * The one thing a node needs to join a fleet: the join token issued on a node that is already in it. It carries where
 * to find the swarm and the credential that proves membership, so there is no address to type and no account to sign in
 * to.
 */
export function RemoteTokenStep({ initialToken, onBack, onContinue }: Props) {
    const [token, setToken] = useState(initialToken)
    const [touched, setTouched] = useState(false)
    const [pasteFailed, setPasteFailed] = useState(false)
    const trimmed = token.trim()
    const problem = tokenProblem(token)
    const error = touched ? problem : undefined
    const canContinue = trimmed.length > 0 && problem === undefined

    const paste = async () => {
        setPasteFailed(false)
        try {
            const text = await navigator.clipboard.readText()
            setToken(text.trim())
            setTouched(true)
        } catch {
            // Clipboard reads need permission and a secure context; say so
            // instead of failing silently.
            setPasteFailed(true)
        }
    }

    return (
        <div className="flex flex-col gap-6">
            <StepHeader
                eyebrow="Join token"
                title="Join an existing fleet"
                description="Paste the join token issued on a node that is already in the fleet. It is valid for one hour."
                info="On a node of the fleet, open Nodes → Diagnostics → Add a node and issue a join token. It is shown once and valid for an hour."
            />

            <form
                id="join-token-form"
                noValidate
                onSubmit={(event) => {
                    event.preventDefault()
                    setTouched(true)
                    if (canContinue) onContinue({ token: trimmed })
                }}
                className="flex flex-col gap-6"
            >
                <FormField
                    id="join-token"
                    label="Join token"
                    info="The token stays on this screen and is sent only to your fleet."
                    hint={
                        pasteFailed
                            ? 'Your browser blocked clipboard access. Paste with Ctrl+V or Cmd+V instead.'
                            : undefined
                    }
                    error={error}
                    action={
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1.5 px-2 text-xs"
                            onClick={() => {
                                void paste()
                            }}
                        >
                            <ClipboardPaste
                                className="size-3.5"
                                aria-hidden="true"
                            />
                            Paste
                        </Button>
                    }
                >
                    <div className="relative">
                        <KeyRound
                            aria-hidden="true"
                            className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4"
                        />
                        <Textarea
                            id="join-token"
                            value={token}
                            onChange={(event) => {
                                setToken(event.target.value)
                            }}
                            onBlur={() => {
                                setTouched(true)
                            }}
                            aria-invalid={error ? true : undefined}
                            aria-describedby={
                                error
                                    ? fieldIds('join-token').error
                                    : pasteFailed
                                      ? fieldIds('join-token').hint
                                      : undefined
                            }
                            placeholder="Paste the join token"
                            className="min-h-28 pl-9 font-mono text-xs break-all"
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                        />
                    </div>
                </FormField>

                <StepFooter
                    back={{ onClick: onBack }}
                    next={{
                        label: 'Continue',
                        form: 'join-token-form',
                        disabled: trimmed.length === 0,
                        disabledReason: 'Paste the join token first',
                    }}
                />
            </form>
        </div>
    )
}
