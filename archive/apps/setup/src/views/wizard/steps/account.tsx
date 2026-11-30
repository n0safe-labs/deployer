'use client'

import { Mail, User } from 'lucide-react'
import { useState } from 'react'

import { Field, Heading, IconInput, PasswordField } from '../ui'
import { accountFieldErrors } from '../validation'

import type { Draft } from '../machine'

interface Props {
    draft: Draft
    patch: (patch: Partial<Draft>) => void
    /** The operator tried to continue: show every error, not only the visited ones. */
    attempted: boolean
}

type FieldName = 'username' | 'email' | 'password'

export function AccountStep({ draft, patch, attempted }: Props) {
    const [touched, setTouched] = useState<Record<FieldName, boolean>>({
        username: false,
        email: false,
        password: false,
    })
    const errors = accountFieldErrors(draft.account)
    const shown = (name: FieldName) =>
        attempted || touched[name] ? errors[name] : undefined
    const visit = (name: FieldName) => {
        setTouched((current) => ({ ...current, [name]: true }))
    }
    const set = (name: FieldName, value: string) => {
        patch({ account: { ...draft.account, [name]: value } })
    }

    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow="Admin account"
                title="Create the admin account"
                description="You sign in with it and manage every node of the platform from it."
            />
            <Field
                id="setup-username"
                label="Username"
                hint="You sign in with this name."
                error={shown('username')}
            >
                <IconInput
                    id="setup-username"
                    icon={User}
                    value={draft.account.username}
                    onChange={(event) => {
                        set('username', event.target.value)
                    }}
                    onBlur={() => {
                        visit('username')
                    }}
                    invalid={shown('username') !== undefined}
                    hasHint
                    placeholder="admin"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <Field
                id="setup-email"
                label="Email"
                hint="For account recovery and security notices."
                error={shown('email')}
            >
                <IconInput
                    id="setup-email"
                    icon={Mail}
                    type="email"
                    value={draft.account.email}
                    onChange={(event) => {
                        set('email', event.target.value)
                    }}
                    onBlur={() => {
                        visit('email')
                    }}
                    invalid={shown('email') !== undefined}
                    hasHint
                    placeholder="admin@example.com"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <PasswordField
                id="setup-password"
                value={draft.account.password}
                onChange={(value) => {
                    set('password', value)
                }}
                onBlur={() => {
                    visit('password')
                }}
                error={shown('password')}
            />
        </div>
    )
}
