'use client'

import { useForm } from '@tanstack/react-form'
import { useState } from 'react'
import { toast } from 'sonner'
import z from 'zod/v4'

import { projectAssignableRoleSchema } from '@deployer/contracts-entities'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { RoleDescription, RoleMatrix } from '@/components/auth/role-matrix'
import { Form, FormField, FormSheet } from '@/components/forms'

/** What a member may be invited AS — `owner` is transferred, not invited. */
export type ProjectRole = z.infer<typeof projectAssignableRoleSchema>

const inviteSchema = z.object({
    email: z.string().trim().pipe(z.email('Enter a valid email address')),
    role: projectAssignableRoleSchema,
})

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Mount only while open so the form always starts empty. */
export function InviteMemberDialog({
    pending,
    onInvite,
    onClose,
}: {
    pending: boolean
    onInvite: (email: string, role: ProjectRole) => Promise<void>
    onClose: () => void
}) {
    const [showMatrix, setShowMatrix] = useState(false)
    const form = useForm({
        defaultValues: { email: '', role: 'member' as ProjectRole },
        onSubmit: async ({ value }) => {
            const parsed = inviteSchema.safeParse(value)
            if (!parsed.success) {
                toast.error(parsed.error.issues[0]?.message ?? 'Invalid input')
                return
            }
            await onInvite(parsed.data.email, parsed.data.role)
        },
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Add a member"
            description="Add an existing account to this project with the role you choose. They get access immediately. If the person has no account yet, create one in Settings → Users first."
            pending={pending}
            footer={
                <>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={onClose}
                        disabled={pending}
                    >
                        Cancel
                    </Button>
                    <form.Subscribe selector={(s) => s.isSubmitting}>
                        {(isSubmitting) => (
                            <Button
                                type="submit"
                                form="invite-member-form"
                                disabled={isSubmitting || pending}
                            >
                                {pending ? 'Adding…' : 'Add member'}
                            </Button>
                        )}
                    </form.Subscribe>
                </>
            }
        >
            <Form
                id="invite-member-form"
                pending={pending}
                onSubmit={() => {
                    void form.handleSubmit()
                }}
                className="grid gap-4"
            >
                <form.Field name="email">
                    {(field) => (
                        <FormField
                            label="Email"
                            required
                            hint="The address of an existing account."
                            validate={(value) =>
                                !value.trim()
                                    ? 'Enter an email address.'
                                    : EMAIL.test(value.trim())
                                      ? undefined
                                      : 'Enter a valid email address.'
                            }
                        >
                            <Input
                                type="email"
                                placeholder="colleague@example.com"
                                autoComplete="email"
                                value={field.state.value}
                                onChange={(e) => {
                                    field.handleChange(e.target.value)
                                }}
                                onBlur={field.handleBlur}
                            />
                        </FormField>
                    )}
                </form.Field>
                <form.Field name="role">
                    {(field) => (
                        <FormField
                            label="Role"
                            id="invite-role"
                            required
                        >
                            <Select
                                value={field.state.value}
                                onValueChange={(v) => {
                                    field.handleChange(
                                        projectAssignableRoleSchema.parse(v)
                                    )
                                }}
                            >
                                <SelectTrigger id="invite-role">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {projectAssignableRoleSchema.options.map(
                                        (r) => (
                                            <SelectItem key={r} value={r}>
                                                {r}
                                            </SelectItem>
                                        )
                                    )}
                                </SelectContent>
                            </Select>
                        </FormField>
                    )}
                </form.Field>
                <form.Field name="role">
                    {(field) => (
                        <div className="space-y-2">
                            <RoleDescription role={field.state.value} />
                            <Button
                                type="button"
                                variant="link"
                                size="sm"
                                className="h-auto justify-start p-0 text-xs"
                                aria-expanded={showMatrix}
                                onClick={() => {
                                    setShowMatrix((open) => !open)
                                }}
                            >
                                {showMatrix
                                    ? 'Hide what each role can do'
                                    : 'What can each role do?'}
                            </Button>
                            {showMatrix ? (
                                <RoleMatrix
                                    highlight={field.state.value}
                                    className="max-h-64 overflow-y-auto"
                                />
                            ) : null}
                        </div>
                    )}
                </form.Field>
            </Form>
        </FormSheet>
    )
}
