import type { ProjectTransferReport } from '@deployer/bff-contracts'
import { InlineAlert } from '@deployer/ui/dashboard'

import {
    requiredSecretLabel,
    transferActionLabel,
    transferKindLabel,
    transferStatusLabel,
    transferStatusTone,
    transferSummary,
    visibleTransferRows,
} from './model'

/** The one report rendering: preview, import, clone and move all answer this shape. */
export function TransferReportView({
    report,
}: {
    report: ProjectTransferReport
}) {
    const tone = transferStatusTone(report)
    const { rows, hidden } = visibleTransferRows(report)

    return (
        <div className="space-y-4" aria-live="polite">
            <InlineAlert
                tone={tone === 'success' ? 'info' : tone}
                title={transferStatusLabel(report)}
            >
                <p>{transferSummary(report)}</p>
                {report.errors.map((error) => (
                    <p key={error.message} className="mt-1">
                        {error.message}
                    </p>
                ))}
            </InlineAlert>

            {report.requiredSecrets.length === 0 ? null : (
                <section className="border-border rounded-lg border">
                    <header className="border-border bg-muted/40 border-b px-4 py-3">
                        <h3 className="font-medium">
                            Secrets to supply after import
                        </h3>
                        <p className="text-muted-foreground text-sm">
                            Values were intentionally omitted from the document.
                            Set each one in the service or environment Variables
                            tab before the next deploy.
                        </p>
                    </header>
                    <ul className="divide-border divide-y">
                        {report.requiredSecrets.map((secret) => (
                            <li
                                key={`${secret.resource}:${secret.resourceKey ?? ''}:${secret.key}`}
                                className="px-4 py-2 font-mono text-xs"
                            >
                                {requiredSecretLabel(secret)}
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {report.resources.length === 0 ? null : (
                <section className="border-border overflow-auto rounded-lg border">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-muted/50">
                            <tr>
                                <th className="px-4 py-2 font-medium">Kind</th>
                                <th className="px-4 py-2 font-medium">
                                    Source
                                </th>
                                <th className="px-4 py-2 font-medium">
                                    Target
                                </th>
                                <th className="px-4 py-2 font-medium">
                                    Action
                                </th>
                                <th className="px-4 py-2 font-medium">
                                    Reason
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((entry, index) => (
                                <tr
                                    key={`${String(index)}-${entry.kind}-${entry.sourceKey ?? ''}-${entry.targetName ?? ''}`}
                                    className="border-border border-t align-top"
                                >
                                    <td className="px-4 py-2 whitespace-nowrap">
                                        {transferKindLabel(entry.kind)}
                                    </td>
                                    <td className="px-4 py-2 font-mono text-xs">
                                        {entry.sourceName ??
                                            entry.sourceKey ??
                                            '—'}
                                    </td>
                                    <td className="px-4 py-2 font-mono text-xs">
                                        {entry.targetName ??
                                            entry.targetId ??
                                            '—'}
                                    </td>
                                    <td className="px-4 py-2 whitespace-nowrap">
                                        {transferActionLabel(entry.action)}
                                    </td>
                                    <td className="text-muted-foreground px-4 py-2">
                                        {entry.reason ?? '—'}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {hidden === 0 ? null : (
                        <p className="text-muted-foreground border-border border-t px-4 py-2 text-xs">
                            {String(hidden)} more resources in the report.
                        </p>
                    )}
                </section>
            )}
        </div>
    )
}
