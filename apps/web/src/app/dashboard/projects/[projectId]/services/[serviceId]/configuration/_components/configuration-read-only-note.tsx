import { ShieldAlert } from 'lucide-react'

import {
    Alert,
    AlertDescription,
} from '@n0safe-labs/ui/components/shadcn/alert'

/**
 * The one read-only statement for the configuration pages: a viewer keeps the
 * fields visible (disabled) and is told which capability is missing, instead of
 * filling a form that the API will refuse.
 */
export function ConfigurationReadOnlyNote() {
    return (
        <Alert>
            <ShieldAlert className="size-4" />
            <AlertDescription>
                These settings are read-only. Changing them requires the{' '}
                <code>service:update</code> permission on this project.
            </AlertDescription>
        </Alert>
    )
}
