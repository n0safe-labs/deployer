/**
 * Copy for the failover execution and game-day drill screen.
 *
 * Kept in a plain `.ts` module so the route components render every visible
 * string from here (no JSX literals) and the strings can move into the message
 * catalogs later without changing component structure.
 */
export const copy = {
    page: {
        title: 'Failover execution',
        description:
            'Multi-region failover executions and game-day drills. Every row shows persisted state; a refusal names the missing dependency and the manual runbook path.',
        loadingLabel: 'Loading failover execution',
        errorArea: 'failover execution',
        readOnlyTitle: 'Read-only view',
        readOnlyHint:
            'You can inspect executions and drills, but creating, starting, resuming, rolling back or running them requires the cluster:operate capability. The server remains the authority.',
        deniedTitle: 'Not available to your role',
        deniedMessage: (what: string): string =>
            `Your role cannot read ${what}. Ask someone who administers the platform if you need it.`,
        staleTitle: 'This view may be out of date',
        staleMessage:
            'The last refresh failed, so you are seeing what was read before.',
        refresh: 'Refresh',
        cancel: 'Cancel',
        close: 'Close',
    },
    common: {
        placeholder: '—',
        unknown: 'Unknown',
        manualPathLabel: 'Manual path',
    },
    errors: {
        generic: 'The request failed and the API did not say why. Try again.',
        otherTitle: 'Action failed',
        refusedTitle: 'Failover refused',
        refusedGuidance:
            'The preflight refused this operation; nothing was marked successful. Follow the manual runbook path below.',
        conflictTitle: 'Conflict with persisted state',
        conflictTitleFor: (code: string): string => `Conflict: ${code}`,
        conflictGuidance:
            'Refresh and inspect the existing failover record before trying again.',
        existingExecution: (id: string): string => `Existing execution: ${id}`,
        existingDrill: (id: string): string => `Existing drill: ${id}`,
        manualPathNote:
            'No automatic switch was called while the required dependency is unavailable.',
    },
    filters: {
        modes: {
            all: 'All modes',
            live: 'Live',
            drill: 'Drill',
        },
        executionStatuses: {
            all: 'All statuses',
            pending: 'Pending',
            running: 'Running',
            succeeded: 'Succeeded',
            partial: 'Partial',
            failed: 'Failed',
            rolled_back: 'Rolled back',
            rollback_failed: 'Rollback failed',
            refused: 'Refused',
        },
        drillStatuses: {
            all: 'All statuses',
            planned: 'Planned',
            running: 'Running',
            completed: 'Completed',
            blocked: 'Blocked',
            failed: 'Failed',
        },
    },
    executionForm: {
        createTitle: 'New failover execution',
        createDescription:
            'Preflight runs first. A live execution calls the configured traffic switch; a drill run simulates without changing live traffic.',
        modeLabel: 'Mode',
        modeLive: 'Live',
        modeLiveDescription:
            'Runs the real global traffic switch. Requires the switch capability.',
        modeDrill: 'Drill',
        modeDrillDescription:
            'Dry run with simulation: true. Never calls the live switch.',
        fromRegionLabel: 'Source region',
        fromRegionHint: 'Region traffic currently leaves from.',
        fromRegionPlaceholder: 'eu-1',
        toRegionLabel: 'Target region',
        toRegionHint: 'Region to fail over to; must differ from the source.',
        toRegionPlaceholder: 'us-1',
        environmentIdLabel: 'Environment id',
        environmentIdHint: 'Optional environment UUID to scope this failover.',
        environmentIdPlaceholder: 'Environment UUID',
        projectIdLabel: 'Project id',
        projectIdHint: 'Optional project UUID to scope this failover.',
        projectIdPlaceholder: 'Project UUID',
        maxLagLabel: 'Max replication lag (seconds)',
        maxLagHint: 'Optional bounded wait for replication lag, 0–86400.',
        maxLagPlaceholder: 'Leave blank for the default',
        submit: 'Create execution',
        cancel: 'Cancel',
        submitErrorTitle: 'Could not create the execution',
    },
    drillForm: {
        createTitle: 'New game-day drill',
        createDescription:
            'A game-day drill always runs with simulation: true and never changes live traffic.',
        scenarioLabel: 'Scenario',
        scenarioHint: 'What failure this drill rehearses.',
        scenarioPlaceholder: 'Region loss game day',
        checklistLabel: 'Checklist',
        checklistHint:
            'Optional, one item per line (max 50, 200 characters each). Leave blank to use the server default checklist.',
        checklistPlaceholder:
            'Verify target data replica\nDrain source writers',
        notesLabel: 'Notes',
        notesHint: 'Optional rehearsal notes (max 4000 characters).',
        submit: 'Create drill',
        cancel: 'Cancel',
        submitErrorTitle: 'Could not create the drill',
    },
    validation: {
        regionRequired: 'Enter a region.',
        regionTooLong: 'Keep each region under 120 characters.',
        regionsSame: 'The source and target regions must differ.',
        uuidInvalid: (label: string): string =>
            `${label} must be a UUID, or leave it blank.`,
        maxLagInvalid:
            'Enter a whole number of seconds between 0 and 86400, or leave it blank.',
        scenarioRequired: 'Enter a drill scenario.',
        scenarioTooLong: 'Keep the scenario under 500 characters.',
        checklistTooMany: 'Keep the checklist to at most 50 items.',
        checklistItemTooLong: 'Keep each checklist item under 200 characters.',
        notesTooLong: 'Keep notes under 4000 characters.',
    },
    executions: {
        title: 'Failover executions',
        description: 'Persisted live and drill-mode failover runs.',
        caption: 'Failover executions',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'execution' : 'executions'}`,
        refresh: 'Refresh executions',
        createButton: 'New execution',
        emptyTitle: 'No failover executions yet',
        emptyHint:
            'Create an execution to run preflight, or inspect one that was started elsewhere.',
        columns: {
            route: 'Regions',
            status: 'Status',
            mode: 'Mode',
            steps: 'Steps',
            updated: 'Updated',
            environment: 'Environment',
        },
        filters: {
            modeLabel: 'Filter by mode',
            statusLabel: 'Filter by status',
            environmentLabel: 'Filter by environment id',
            environmentPlaceholder: 'Environment UUID',
            clear: 'Clear execution filters',
        },
        simulationWord: 'Simulation',
        openDetailLabel: (title: string): string =>
            `View failover execution ${title}`,
        readWhat: 'failover executions',
    },
    executionDetail: {
        title: 'Execution detail',
        description:
            'Persisted preflight, steps, checkpoint and any typed refusal.',
        refresh: 'Refresh execution',
        close: 'Close detail',
        loading: 'Loading execution',
        missingWhat: 'this failover execution',
        missingHint: 'It may have been removed, or the link is stale.',
        fields: {
            id: 'Execution id',
            mode: 'Mode',
            status: 'Status',
            environment: 'Environment',
            project: 'Project',
            preflight: 'Preflight',
            createdBy: 'Created by',
            created: 'Created',
            started: 'Started',
            finished: 'Finished',
            updated: 'Updated',
            rowVersion: 'Row version',
        },
        simulationTitle: 'Simulated execution',
        staleTitle: 'Stale checkpoint',
        rollbackIncompleteTitle: 'Rollback incomplete',
        rollbackIncompleteMessage:
            'One or more steps failed to compensate. Follow the refusal or manual path before treating this execution as recovered.',
        actions: {
            start: 'Start failover',
            startDrill: 'Start simulation',
            resume: 'Resume failover',
            resumeDrill: 'Resume simulation',
            rollback: 'Roll back failover',
            rollbackDrill: 'Roll back simulation',
        },
        confirm: {
            startTitle: 'Start this failover?',
            startTitleDrill: 'Start this simulation?',
            startConsequenceLive:
                'The execution will run its preflight and, when it passes, drive the configured global traffic switch from the source region to the target region.',
            startConsequenceDrill:
                'The execution will run as a simulation with simulation: true. No live traffic switch is called.',
            startConfirm: 'Start failover',
            resumeTitle: 'Resume this failover?',
            resumeTitleDrill: 'Resume this simulation?',
            resumeConsequence:
                'The execution resumes from its persisted checkpoint and skips steps already completed.',
            resumeConfirm: 'Resume failover',
            rollbackTitle: 'Roll back this failover?',
            rollbackTitleDrill: 'Roll back this simulation?',
            rollbackConsequence:
                'Compensation runs for completed steps. Any compensation failure is persisted as partial or rollback_failed and is not reported as success.',
            rollbackConfirm: 'Roll back failover',
        },
    },
    preflight: {
        title: 'Preflight',
        caption: 'Preflight steps',
        checkedAt: 'Checked at',
        noSteps: 'No preflight steps were recorded.',
        columns: {
            step: 'Step',
            status: 'Status',
            detail: 'Detail',
            dependency: 'Dependency',
        },
    },
    steps: {
        title: 'Steps',
        caption: 'Execution steps',
        empty: 'No steps were recorded for this execution.',
        columns: {
            step: 'Step',
            kind: 'Kind',
            status: 'Status',
            detail: 'Detail',
            attempts: 'Attempts',
        },
        kinds: {
            preflight: 'Preflight',
            execution: 'Execution',
            compensation: 'Compensation',
        },
        simulationWord: 'Simulation',
    },
    checkpoint: {
        title: 'Checkpoint',
        codeLabel: 'Execution checkpoint JSON',
        empty: 'No checkpoint has been recorded yet.',
    },
    drills: {
        title: 'Game-day drills',
        description:
            'Simulated drills persist simulation: true and never change live traffic.',
        caption: 'Game-day drills',
        count: (count: number): string =>
            `${String(count)} ${count === 1 ? 'drill' : 'drills'}`,
        refresh: 'Refresh drills',
        createButton: 'New drill',
        emptyTitle: 'No game-day drills yet',
        emptyHint:
            'Create a drill to rehearse failover without changing live traffic.',
        columns: {
            route: 'Regions',
            scenario: 'Scenario',
            status: 'Status',
            checklist: 'Checklist',
            updated: 'Updated',
            simulation: 'Simulation',
        },
        filters: {
            statusLabel: 'Filter by drill status',
            environmentLabel: 'Filter drill by environment id',
            environmentPlaceholder: 'Environment UUID',
            clear: 'Clear drill filters',
        },
        simulationWord: 'Simulation only',
        runAction: 'Run simulation',
        openDetailLabel: (title: string): string =>
            `View game-day drill ${title}`,
        runErrorTitle: 'Could not run the drill',
        readWhat: 'game-day drills',
    },
    drillDetail: {
        title: 'Drill detail',
        refresh: 'Refresh drill',
        close: 'Close drill detail',
        loading: 'Loading drill',
        missingWhat: 'this game-day drill',
        missingHint: 'It may have been removed, or the link is stale.',
        fields: {
            id: 'Drill id',
            status: 'Status',
            environment: 'Environment',
            project: 'Project',
            execution: 'Execution',
            createdBy: 'Created by',
            created: 'Created',
            updated: 'Updated',
            notes: 'Notes',
        },
        checklistTitle: 'Checklist',
        checklistCaption: 'Drill checklist',
        checklistEmpty: 'No checklist items were recorded.',
        checklistDone: 'Simulated check completed',
        checklistPending: 'Not simulated yet',
        checklistColumnItem: 'Item',
        checklistColumnState: 'State',
        checklistColumnDetail: 'Detail',
        simulationTitle: 'Simulated drill',
        simulationMessage:
            'This drill runs with simulation: true. No live traffic switch is called.',
        staleTitle: 'Stale drill',
        refusalTitle: 'Drill refusal',
        openExecution: 'Open execution',
        noExecution: 'No execution has run for this drill yet.',
        run: 'Run simulation',
        confirmRunTitle: 'Run this game-day simulation?',
        confirmRunConsequence:
            'The drill records simulation: true and never calls the live traffic switch. A blocked or failed simulation stays blocked or failed.',
        confirmRunConfirm: 'Run simulation',
        resultsTitle: 'Simulation results',
        resultsLabel: 'Simulation results JSON',
        resultsEmpty: 'No simulation results have been recorded yet.',
        runErrorTitle: 'Could not run the drill',
    },
    toasts: {
        createExecutionLabel: 'Create failover execution',
        executionCreated: (fromRegion: string, toRegion: string): string =>
            `Failover execution ${fromRegion} → ${toRegion} created`,
        startLabel: 'Start failover',
        startSuccess: 'Failover succeeded',
        startSimulationSuccess:
            'Simulation succeeded — no live traffic changed',
        resumeLabel: 'Resume failover',
        resumeSuccess: 'Failover resumed and succeeded',
        resumeSimulationSuccess:
            'Simulation resumed and succeeded — no live traffic changed',
        rollbackLabel: 'Roll back failover',
        rollbackSuccess: 'Failover rolled back',
        rollbackSimulationSuccess: 'Simulation rolled back',
        createDrillLabel: 'Create game-day drill',
        drillCreated: 'Game-day drill created with simulation: true',
        runDrillLabel: 'Run game-day drill simulation',
        runDrillSuccess:
            'Game-day drill simulation completed — no live traffic changed',
    },
} as const
