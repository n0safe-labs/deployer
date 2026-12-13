'use client'

import { FileDown } from 'lucide-react'

import { Button } from '@deployer/ui/dashboard'

import { useDownloadIncidentReport } from './postmortems/postmortem-hooks'

/**
 * "Incident report": generate the last 30 days from the live ledger and save it.
 *
 * The generation is a real read at click time; the downloaded file is the stored
 * body, not a re-render. A failed generation reports the source's reason through the
 * toast and downloads nothing.
 */
export function IncidentReportButton() {
    const report = useDownloadIncidentReport()
    return (
        <Button
            variant="secondary"
            loading={report.pending}
            onClick={() => {
                report.mutate()
            }}
        >
            <FileDown aria-hidden />
            Incident report
        </Button>
    )
}
