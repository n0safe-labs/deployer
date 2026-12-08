'use client'

import {
    Field,
    FormSheet,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { usePullImage } from '@/domains/fleet/hooks'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = { reference: string }

/** A reference the engine can resolve; the server answers with the error when it cannot pull it. */
function validateReference(value: string): string | null {
    const reference = value.trim()
    if (reference.length === 0) return 'Name an image to pull.'
    if (/\s/.test(reference)) return 'A reference cannot contain spaces.'
    if (reference.length > 512) return 'That reference is too long.'
    return null
}

export function PullImageSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const pull = usePullImage()
    const form = useFormState<Values>({
        initial: { reference: '' },
        validate: (values) => {
            const problem = validateReference(values.reference)
            return problem === null ? {} : { reference: problem }
        },
    })

    const close = () => {
        form.reset()
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (next) onOpenChange(true)
                else close()
            }}
            title="Pull an image"
            description="Fetch an image onto this console node’s engine now, so a deploy does not wait for it."
            submitLabel="Pull image"
            pending={pull.pending}
            onSubmit={form.submit(async (values) => {
                try {
                    await pull.mutateAsync(values.reference.trim())
                    close()
                } catch {
                    // The toast names the failure; the sheet stays open for another try.
                }
            })}
        >
            <Field
                label="Image"
                hint="For example nginx:alpine, or a full registry/repository:tag."
                error={form.error('reference')}
                required
            >
                <TextInput
                    {...form.bind('reference')}
                    mono
                    autoComplete="off"
                    placeholder="nginx:alpine"
                />
            </Field>
        </FormSheet>
    )
}
