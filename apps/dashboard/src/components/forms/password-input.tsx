'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useState, type ComponentProps } from 'react'

import { IconButton, TextInput } from '@deployer/ui/dashboard'

import { useT } from '@/i18n/provider'
import { passwordStrength, PASSWORD_MAX } from '@/lib/auth/password'

const METER_TONE = ['bg-fault', 'bg-fault', 'bg-motion', 'bg-live'] as const

/** Three bars and a sentence: how strong the password is and what would make it stronger. */
function StrengthGuide({ value }: { value: string }) {
    const strength = passwordStrength(value)
    return (
        <div className="space-y-1.5" aria-live="polite">
            <div aria-hidden className="flex gap-1">
                {[1, 2, 3].map((step) => (
                    <span
                        key={step}
                        className={`h-1 flex-1 rounded-full ${
                            step <= strength.level
                                ? METER_TONE[strength.level]
                                : 'bg-muted'
                        }`}
                    />
                ))}
            </div>
            <p className="text-muted-foreground text-sm">
                <span className="text-foreground font-medium">
                    {strength.word}.
                </span>{' '}
                {strength.advice}
            </p>
        </div>
    )
}

/**
 * A password box with a show/hide button, for use inside a `Field` (it is wired like a
 * `TextInput`). `strength` adds the strength guide: pass it where a NEW password is chosen, not
 * where an existing one is typed.
 */
export function PasswordInput({
    value,
    strength = false,
    defaultShown = false,
    className,
    ...props
}: Omit<ComponentProps<typeof TextInput>, 'type' | 'value' | 'mono'> & {
    /** Leave out for an uncontrolled box (the sign-in form reads its own fields). */
    value?: string
    /** Needs `value`: a strength guide for a controlled field. */
    strength?: boolean
    /** Start with the characters visible (remount with a new `key` to reveal one set from outside). */
    defaultShown?: boolean
}) {
    const t = useT()
    const [shown, setShown] = useState(defaultShown)
    return (
        <div className="space-y-2">
            <div className="relative">
                <TextInput
                    maxLength={PASSWORD_MAX}
                    spellCheck={false}
                    autoCapitalize="none"
                    {...props}
                    {...(value === undefined ? {} : { value })}
                    type={shown ? 'text' : 'password'}
                    className={`pr-11 ${className ?? ''}`}
                />
                <IconButton
                    aria-label={shown ? t('password.hide') : t('password.show')}
                    aria-pressed={shown}
                    size="sm"
                    tooltip={false}
                    className="absolute top-0.5 right-0.5"
                    onClick={() => {
                        setShown((current) => !current)
                    }}
                >
                    {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                </IconButton>
            </div>
            {strength && value !== undefined && value !== '' ? (
                <StrengthGuide value={value} />
            ) : null}
        </div>
    )
}
