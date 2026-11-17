'use client'

import { useForm } from '@tanstack/react-form'
import { useState } from 'react'
import { toast } from 'sonner'
import z from 'zod/v4'

import { projectAssignableRoleSchema } from '@deployer/contracts-entities'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import {
    RoleDescription,
    RoleMatrix,
} from '@/components/auth/role-matrix'

/** What a member may be invited AS — `owner` is transferred, not invited. */
export type ProjectRole = z.infer<typeof projectAssignableRoleSchema>

const inviteSchema = z.object({
    email: z.string().trim().pipe(z.email('Enter a valid email address')),
    role: projectAssignableRoleSchema,
})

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
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Add a member</DialogTitle>
                    <DialogDescription>
                        Add an existing account to this project with the role
                        you choose. They get access immediately. If the person
                        has no account yet, create one in Settings → Users
                        first.
                    </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-4">
                    <form.Field name="email">
                        {(field) => (
                            <div className="grid gap-2">
                                <Label htmlFor="invite-email">Email</Label>
                                <Input
                                    id="invite-email"
                                    type="email"
                                    placeholder="colleague@example.com"
                                    value={field.state.value}
                                    onChange={(e) => {
                                        field.handleChange(e.target.value)
                                    }}
                                />
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="role">
                        {(field) => (
                            <div className="grid gap-2">
                                <Label htmlFor="invite-role">Role</Label>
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
                </div>
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={onClose}
                        disabled={pending}
                    >
                        Cancel
                    </Button>
                    <form.Subscribe selector={(s) => s.isSubmitting}>
                        {(isSubmitting) => (
                            <Button
                                onClick={() => {
                                    void form.handleSubmit()
                                }}
                                disabled={isSubmitting || pending}
                            >
                                {pending ? 'Adding…' : 'Add member'}
                            </Button>
                        )}
                    </form.Subscribe>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
