import { redirect } from 'next/navigation'
import { SettingsNotifications } from '@/routes'

/** Notifications live under Settings; this address forwards there. */
export default function NotificationsRedirect(): never {
    redirect(SettingsNotifications())
}
