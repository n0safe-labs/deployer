import type { ReactNode } from 'react'

/**
 * One anchor of the environment editor (`wave-4/07 §3`): a hairline section, a
 * heading the anchor nav points at, and the controls that edit exactly what it
 * shows.
 */
export function EditorSection({
    id,
    title,
    description,
    children,
}: {
    id: string
    title: string
    description: ReactNode
    children: ReactNode
}) {
    return (
        <section
            id={id}
            aria-labelledby={`${id}-heading`}
            className="border-border/60 scroll-mt-24 space-y-4 border-t pt-6"
        >
            <div className="space-y-1">
                <h2
                    id={`${id}-heading`}
                    className="text-base font-semibold tracking-tight"
                >
                    {title}
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    {description}
                </p>
            </div>
            {children}
        </section>
    )
}
