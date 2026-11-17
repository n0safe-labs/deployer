'use client'

import { Check, X } from 'lucide-react'

/**
 * "A copy" is a list, not a promise.
 *
 * Mirrors what the server's clone actually does: it re-creates the environment
 * row with the source's kind, rules, trigger, description, domain and
 * deployment config, and deliberately drops runtime metadata. Service links,
 * variables and the pause state are not part of the payload, so they are named
 * here rather than discovered after the fact.
 */
export function CloneManifest() {
    return (
        <section
            aria-label="What the clone copies"
            className="border-border/70 rounded-lg border p-3"
        >
            <p className="mb-2 text-sm font-medium">What the copy includes</p>
            <ul className="text-muted-foreground grid gap-1 text-sm">
                <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Kind, deployment rules, traffic limits and replicas
                </li>
                <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Trigger, description, domain and deployment config
                </li>
                <li className="flex items-start gap-2">
                    <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Service membership — enable services on the matrix after
                    cloning
                </li>
                <li className="flex items-start gap-2">
                    <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Variables — environments do not store variables yet;
                    project defaults apply to every environment
                </li>
                <li className="flex items-start gap-2">
                    <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Pause state — the copy starts active
                </li>
            </ul>
        </section>
    )
}
