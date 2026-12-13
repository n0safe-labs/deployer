'use client'

import {
    useMutation,
    useQueryClient,
    type QueryKey,
    type UseMutationOptions,
} from '@tanstack/react-query'

import { notify } from '@deployer/ui/dashboard'

export type MutationToastOptions<TData, TError, TVariables, TContext> =
    UseMutationOptions<TData, TError, TVariables, TContext> & {
        /**
         * The button's label ("Rename service"). The failure toast says "Couldn’t rename project"
         * with the same verb, followed by what the API said.
         */
        label: string
        /** The success toast: the same verb in the past tense ("Project renamed"). */
        success: string | ((data: TData, variables: TVariables) => string)
        /**
         * A resolved mutation is not always a success: a delivery test answers
         * `{ delivered: false }` without throwing. Return false here and the
         * toast reports "Couldn't <label>" plus `failure`, not a green success.
         */
        successWhen?: (data: TData, variables: TVariables) => boolean
        /** The refusal sentence when `successWhen` returns false. */
        failure?: string | ((data: TData, variables: TVariables) => string)
        /** Queries to refetch after success (`orpc.services.key()`, `queryKeys.list(…)`). */
        invalidate?: readonly QueryKey[]
    }

/**
 * `useMutation` plus the feedback every action needs: a success toast in the button's own verb,
 * an error toast that says what broke, query invalidation, and a `pending` flag for the button.
 *
 * ```tsx
 * const rename = useMutationToast({
 *   label: 'Rename service',
 *   success: 'Project renamed',
 *   mutationFn: (name: string) => client.services.update({ id, name }),
 *   invalidate: [orpc.services.key()],
 *   onSuccess: () => setOpen(false),
 * })
 * <Button loading={rename.pending} onClick={() => rename.mutate(name)}>Rename service</Button>
 * ```
 * Prefer `mutate` over `mutateAsync`: failures are already reported, and `mutate` does not throw.
 * Your own `onSuccess` / `onError` still run, after the toast.
 */
export function useMutationToast<
    TData = unknown,
    TError = Error,
    TVariables = void,
    TContext = unknown,
>(options: MutationToastOptions<TData, TError, TVariables, TContext>) {
    const queryClient = useQueryClient()
    const {
        label,
        success,
        successWhen,
        failure,
        invalidate,
        ...mutationOptions
    } = options

    const mutation = useMutation<TData, TError, TVariables, TContext>({
        ...mutationOptions,
        onSuccess: (...args) => {
            const [data, variables] = args
            for (const queryKey of invalidate ?? []) {
                void queryClient.invalidateQueries({ queryKey })
            }
            if (successWhen !== undefined && !successWhen(data, variables)) {
                const reason =
                    typeof failure === 'function'
                        ? failure(data, variables)
                        : (failure ?? 'The request was refused.')
                notify.failure(label, new Error(reason))
                return mutationOptions.onSuccess?.(...args)
            }
            notify.success(
                typeof success === 'function'
                    ? success(data, variables)
                    : success
            )
            return mutationOptions.onSuccess?.(...args)
        },
        onError: (...args) => {
            notify.failure(label, args[0])
            return mutationOptions.onError?.(...args)
        },
    })

    return { ...mutation, pending: mutation.isPending }
}
