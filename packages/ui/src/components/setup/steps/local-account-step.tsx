'use client'

import { useForm, useSelector } from '@tanstack/react-form'
import { Mail, User } from 'lucide-react'
import { useRef } from 'react'

import {
    FormField,
    IconInput,
    PasswordField,
} from '@deployer/ui/components/setup/form-field'
import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'
import {
    accountProblems,
    accountSchema,
    sentence,
} from '@deployer/ui/components/setup/wizard-validation'
interface Props {
    initial: { username: string; email: string; password: string }
    onBack: () => void
    onContinue: (data: {
        username: string
        email: string
        password: string
    }) => void
}

/** The first error of a field, but only once the operator has visited it or tried to submit. */
function visibleError(meta: {
    isTouched: boolean
    errors: readonly unknown[]
}): string | undefined {
    if (!meta.isTouched || meta.errors.length === 0) return undefined
    const first = meta.errors[0]
    if (typeof first === 'string') return first
    if (
        typeof first === 'object' &&
        first !== null &&
        'message' in first &&
        typeof first.message === 'string'
    ) {
        return first.message
    }
    return undefined
}

export function LocalAccountStep({ initial, onBack, onContinue }: Props) {
    const formRef = useRef<HTMLFormElement | null>(null)

    const form = useForm({
        defaultValues: {
            username: initial.username,
            email: initial.email,
            password: initial.password,
        },
        validators: {
            onChange: accountSchema,
        },
        onSubmit: ({ value }) => {
            onContinue({
                username: value.username.trim(),
                email: value.email.trim(),
                password: value.password,
            })
        },
    })

    // The button follows the form: disabled until the account is complete, with
    // the missing pieces named. The rules come from `wizard-validation`, the same
    // ones the review screen and the final guard use.
    const values = useSelector(form.store, (state) => state.values)
    const problems = accountProblems(values)

    return (
        <div className="flex flex-col gap-6">
            <StepHeader
                eyebrow="Admin account"
                title="Create the admin account"
                description="This account signs in to the platform and manages every node of the mesh, so use a strong password."
                info="This account owns the new mesh and has full administrative rights over every node you add later. Keep its password in a password manager."
            />

            <form
                id="setup-account-form"
                ref={formRef}
                noValidate
                onSubmit={(event) => {
                    event.preventDefault()
                    void form.handleSubmit().then(() => {
                        // A failed submit must not be silent: move focus to the
                        // first field that needs attention.
                        const firstInvalid =
                            formRef.current?.querySelector<HTMLElement>(
                                '[aria-invalid="true"]'
                            )
                        firstInvalid?.focus()
                    })
                }}
                className="flex flex-col gap-5"
            >
                <form.Field name="username">
                    {(field) => {
                        const error = visibleError(field.state.meta)
                        return (
                            <FormField
                                id="setup-username"
                                label="Username"
                                hint="You sign in with this name."
                                error={error}
                            >
                                <IconInput
                                    id="setup-username"
                                    icon={User}
                                    value={field.state.value}
                                    onChange={(event) => {
                                        field.handleChange(event.target.value)
                                    }}
                                    onBlur={field.handleBlur}
                                    invalid={error !== undefined}
                                    hasHint
                                    placeholder="admin"
                                    autoComplete="username"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    required
                                />
                            </FormField>
                        )
                    }}
                </form.Field>

                <form.Field name="email">
                    {(field) => {
                        const error = visibleError(field.state.meta)
                        return (
                            <FormField
                                id="setup-email"
                                label="Email"
                                hint="For account recovery and security notices."
                                error={error}
                            >
                                <IconInput
                                    id="setup-email"
                                    icon={Mail}
                                    type="email"
                                    value={field.state.value}
                                    onChange={(event) => {
                                        field.handleChange(event.target.value)
                                    }}
                                    onBlur={field.handleBlur}
                                    invalid={error !== undefined}
                                    hasHint
                                    placeholder="admin@example.com"
                                    autoComplete="email"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    required
                                />
                            </FormField>
                        )
                    }}
                </form.Field>

                <form.Field name="password">
                    {(field) => (
                        <PasswordField
                            id="setup-password"
                            value={field.state.value}
                            onChange={field.handleChange}
                            onBlur={field.handleBlur}
                            error={visibleError(field.state.meta)}
                        />
                    )}
                </form.Field>

                <StepFooter
                    back={{ onClick: onBack }}
                    next={{
                        label: 'Review',
                        form: 'setup-account-form',
                        disabled: problems.length > 0,
                        disabledReason:
                            problems.length > 0
                                ? `Still needed: ${sentence(problems)}.`
                                : undefined,
                    }}
                />
            </form>
        </div>
    )
}
