import { toast } from 'sonner'

import { lowerFirst } from '../lib/format'

/**
 * Toasts. Mount `<Toaster />` once in the app (the dashboard does, in `providers.tsx`); call these
 * from anywhere.
 *
 * Wording rule: the success toast mirrors the button ("Rename project" -> "Project renamed") and
 * the failure toast reuses the SAME verb phrase ("Couldn't rename project") plus what broke.
 */
export { toast }

/** What a thrown value says, for a toast description. Never "[object Object]". */
export function errorMessage(error: unknown): string {
    if (typeof error === 'string' && error.trim() !== '') return error
    if (error instanceof Error && error.message.trim() !== '') return error.message
    if (typeof error === 'object' && error !== null && 'message' in error) {
        const message = (error as { message: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') return message
    }
    return 'The API did not say why. Try again.'
}

/** "Rename project" -> "Couldn’t rename project". */
export function failureTitle(label: string): string {
    return `Couldn’t ${lowerFirst(label.trim())}`
}

export const notify = {
    /** `notify.success('Project renamed')`. */
    success(message: string, description?: string): void {
        toast.success(message, description ? { description } : undefined)
    },
    /** `notify.failure('Rename project', error)` -> "Couldn’t rename project" + the reason. */
    failure(label: string, error?: unknown): void {
        toast.error(failureTitle(label), {
            description: error === undefined ? undefined : errorMessage(error),
        })
    },
    info(message: string, description?: string): void {
        toast.info(message, description ? { description } : undefined)
    },
    /** For work the user started and will wait on; resolves the toast with the promise. */
    promise<T>(
        promise: Promise<T>,
        messages: { loading: string; success: string; failureLabel: string }
    ): void {
        void toast.promise(promise, {
            loading: messages.loading,
            success: messages.success,
            error: (error: unknown) =>
                `${failureTitle(messages.failureLabel)}. ${errorMessage(error)}`,
        })
    },
}
