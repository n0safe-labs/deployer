import { redirect } from 'next/navigation'

/** Notifications live under Settings; this address forwards there. */
export default function NotificationsRedirect(): never {
    redirect('/settings/notifications')
}
