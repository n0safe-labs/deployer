/** The audit actor a request writes as; a display name is preferred, then the address. */
export function notificationActor(user: {
    readonly id: string
    readonly name?: string | null
    readonly email?: string | null
}): { readonly userId: string; readonly label: string } {
    const name = user.name?.trim() ?? ''
    return {
        userId: user.id,
        label: name !== '' ? name : (user.email ?? user.id),
    }
}
