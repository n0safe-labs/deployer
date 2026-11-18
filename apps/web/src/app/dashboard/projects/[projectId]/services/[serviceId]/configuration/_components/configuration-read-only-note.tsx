/**
 * The one read-only statement for the configuration sections. A viewer keeps the
 * fields visible (disabled) and is told which capability is missing — a missing
 * permission, never a missing contract field (wave-4/09 §4.2).
 */
export function ConfigurationReadOnlyNote() {
    return (
        <p className="text-muted-foreground text-sm">
            Read-only. Changing these settings needs the{' '}
            <code className="font-mono text-xs">service:update</code> permission
            on this project.
        </p>
    )
}
