/**
 * Copy for the alerts configuration, dry-run preview and history surfaces.
 *
 * Kept in a `.ts` module so every user-facing string can be migrated to the
 * message catalogs without touching the `.tsx` screens.
 */
export const copy = {
    common: {
        placeholder: '—',
        separator: ' · ',
        yes: 'Yes',
        no: 'No',
    },
    scope: {
        options: {
            platform: {
                label: 'Platform (everything)',
                description: 'Every service, project and platform signal.',
            },
            project: {
                label: 'One project',
                description:
                    'The project’s services plus project SLO objectives.',
            },
            service: {
                label: 'One service',
                description:
                    'A single service’s metrics, health and service SLO objectives.',
            },
        },
        words: {
            platform: 'Platform',
            project: 'Project',
            service: 'Service',
        },
    },
    severity: {
        critical: 'Critical',
        warning: 'Warning',
        info: 'Info',
    },
    comparator: {
        gt: 'Greater than',
        gte: 'Greater than or equal',
        lt: 'Less than',
        lte: 'Less than or equal',
        eq: 'Equal to',
        neq: 'Not equal to',
    },
    signalKind: {
        metric: {
            label: 'Metric',
            description:
                'Exact metric_samples.metric key, compared with a threshold.',
        },
        health: {
            label: 'Health',
            description:
                'Health probe signal: health.healthy, health.unhealthy or health.responseTimeMs.',
        },
        slo: {
            label: 'SLO',
            description: 'SLO signal: slo.<objectiveKind>.<field>.',
        },
        budget: {
            label: 'Error budget',
            description: 'Error budget signal: budget.<objectiveKind>.<field>.',
        },
        engine: {
            label: 'Engine',
            description: 'Platform engine signal; platform scope only.',
        },
        database: {
            label: 'Database',
            description:
                'Database signal extension; persisted and reported as notChecked until its adapter is available.',
        },
        node: {
            label: 'Node',
            description:
                'Node signal extension; persisted and reported as notChecked until its adapter is available.',
        },
    },
    subjectKind: {
        label: 'Subject kind',
        options: {
            service: 'Service',
            service_environment: 'Service + environment',
            project: 'Project',
            platform: 'Platform',
            platform_alert: 'Platform alert (legacy platform.alert.*)',
        },
        words: {
            service: 'Service',
            service_environment: 'Service + environment',
            project: 'Project',
            platform: 'Platform',
            platform_alert: 'Platform alert',
        },
    },
    ruleType: {
        event: {
            label: 'Event',
            description:
                'A type from the notification vocabulary, delivered when it occurs.',
        },
        signal: {
            label: 'Signal (AND conditions)',
            description:
                'An AND list of metric, health, SLO, budget and engine signals measured on every tick.',
        },
    },
    ruleSheet: {
        titleAdd: 'Add alert rule',
        titleEdit: (name: string): string => `Edit ${name}`,
        description:
            'A rule watches one event or an AND list of real metric, health, SLO, budget and engine signals. It names where it applies, severity, routing and cooldown; the server validates signal keys and evaluates the same row. A test preview evaluates current signals without saving or dispatching.',
        submitAdd: 'Add rule',
        submitSave: 'Save rule',
        fields: {
            name: { label: 'Name' },
            severity: { label: 'Severity' },
            scope: { label: 'Scope' },
            environmentId: {
                label: 'Environment id',
                hint: 'Optional; a rule with one only matches events that name this environment (a deployment event).',
            },
            projectId: { label: 'Project id' },
            serviceId: { label: 'Service id' },
            description: { label: 'Description' },
            ruleType: {
                label: 'Rule type',
                hint: 'An event is a transition delivered by the dispatcher; a signal rule evaluates every enabled AND condition on each evaluator tick.',
            },
            eventType: {
                label: 'Event type',
                hint: 'Only types a producer writes can fire.',
            },
            conditions: {
                label: 'Conditions (all must hold)',
                hint: 'Every enabled condition must hold before the rule fires. Scope resolves subjects: platform checks all services and projects plus platform/engine, project checks its services and project objectives, service checks one service. Disabled rows are kept but ignored. The server validates signal keys.',
            },
            escalationPolicy: {
                label: 'Escalation policy',
                hint: 'A bound policy wins over the platform default for this rule’s incidents.',
            },
            routing: {
                label: 'Routing',
                hint: 'A rule without explicit channels sends to every channel that accepts the event.',
            },
            cooldown: {
                label: 'Cooldown (seconds)',
                hint: 'Minimum time between two pages for the same resource.',
            },
            enabled: { label: 'Enabled' },
            labels: {
                label: 'Labels',
                hint: 'key=value pairs a label silence can match, e.g. team=database.',
            },
            channels: {
                label: 'Channels',
                hint: 'Only these channels receive the rule’s match.',
            },
        },
        placeholders: {
            name: 'Database p95 latency',
            description: 'Why this rule exists',
            labels: 'team=database, tier=critical',
            threshold: 'Threshold',
            duration: 'For (s)',
            channelsEmpty:
                'No channel exists yet. Add one under Settings → Integrations → Notifications.',
            channelOption: (name: string, kind: string): string =>
                `${name} (${kind})`,
            escalationDefault: 'Default policy',
            escalationDefaultSuffix: '(default)',
            everyAcceptingChannel: 'Every accepting channel',
        },
        condition: {
            kindAria: (index: number): string =>
                `Condition ${String(index)} signal kind`,
            metricAria: (index: number): string =>
                `Condition ${String(index)} signal key`,
            comparatorAria: (index: number): string =>
                `Condition ${String(index)} comparison`,
            thresholdAria: (index: number): string =>
                `Condition ${String(index)} threshold`,
            durationAria: (index: number): string =>
                `Condition ${String(index)} duration seconds`,
            enabled: (index: number): string =>
                `Condition ${String(index)} enabled`,
            remove: 'Remove',
            add: 'Add condition',
        },
        signalHints: {
            metric: 'Exact metric_samples.metric key, for example container.cpu. Service and project subjects read that service’s series; the platform subject reads global series.',
            health: (keys: string): string =>
                `Health signal keys: ${keys}. A missing or stale probe is no-data, never healthy.`,
            slo: (objectives: string, fields: string): string =>
                `Use slo.<objectiveKind>.<field>. objectiveKind: ${objectives}. fields: ${fields}. Examples: slo.availability.burnRate.oneHour, slo.deployment-success.observedRatio.`,
            budget: (objectives: string, fields: string): string =>
                `Use budget.<objectiveKind>.<field> (an optional errorBudget. prefix before the field is accepted). objectiveKind: ${objectives}. fields: ${fields}.`,
            engine: (keys: string): string =>
                `Platform engine signal keys: ${keys}.`,
            enginePlatformOnly: (keys: string): string =>
                `Engine signals require the platform subject/scope. Platform engine keys: ${keys}.`,
            database:
                'Database signal extension: persisted on the rule, reported as typed notChecked until a database adapter is wired.',
            node: 'Node signal extension: persisted on the rule, reported as typed notChecked until a node adapter is wired.',
        },
        signalPlaceholders: {
            metric: 'container.cpu',
            health: 'health.healthy',
            slo: 'slo.availability.burnRate.oneHour',
            budget: 'budget.availability.remainingRatio',
            engine: 'engine.nodes.down',
            database: 'database.connections.active',
            node: 'node.ready',
        },
        errors: {
            name: 'Enter a rule name.',
            projectId: 'A project rule needs a project id.',
            serviceId: 'A service rule needs a service id.',
            eventType: 'Choose an event type.',
            noConditions: 'A signal rule needs at least one condition.',
            tooManyConditions: 'A rule may have at most 8 conditions.',
            noEnabledCondition: 'At least one condition must be enabled.',
            incompleteCondition: (index: number): string =>
                `Condition ${String(index)} needs a signal key, a finite threshold and a whole non-negative duration in seconds.`,
        },
    },
    rulePanel: {
        title: 'Alert rules',
        description:
            'Conditions, targets and routing for the alerts this platform sends. An event rule narrows the fixed notification vocabulary; a signal rule evaluates an AND list of the platform’s metric, health, SLO, budget and engine signals.',
        meta: (firing: number, total: number): string =>
            `${String(firing)} firing · ${String(total)} rules`,
        refresh: 'Refresh',
        add: 'Add rule',
        columns: {
            rule: 'Rule',
            target: 'Target',
            severity: 'Severity',
            routing: 'Routing',
            cooldown: 'Cooldown',
            state: 'State',
        },
        target: {
            platform: 'Platform',
            project: (id: string): string => `Project ${id}`,
            service: (id: string): string => `Service ${id}`,
            missing: '—',
        },
        routing: {
            everyChannel: 'Every accepting channel',
            none: 'No channel',
            count: (count: number): string =>
                `${String(count)} channel${count === 1 ? '' : 's'}`,
        },
        cooldown: (seconds: number): string => `${String(seconds)}s`,
        state: {
            disabled: 'Disabled',
            firing: 'Firing',
            armed: 'Armed',
        },
        actions: {
            testSaved: 'Test saved rule',
            edit: 'Edit rule',
            delete: 'Delete rule',
        },
        actionsLabel: (name: string): string => `Actions for ${name}`,
        emptyTitle: 'No alert rule',
        emptyHint:
            'A rule names the condition, target and severity the platform should page on. Without one, platform alerts still reach every accepting channel; a rule makes them specific.',
        readWhat: 'alert rules',
        deleteTitle: 'Delete this rule?',
        deleteTitleNamed: (name: string): string => `Delete ${name}?`,
        deleteConsequence:
            'The next event falls back to the channel matrix without this rule’s routing, severity and cooldown. History is kept in the audit log.',
        deleteConfirm: 'Delete rule',
    },
    dryRun: {
        sectionTitle: 'Test preview',
        sectionHint:
            'Evaluate the current draft against real signals without saving or dispatching. The test run is persisted in history.',
        button: 'Test preview',
        savedButton: 'Test saved rule',
        loading: 'Testing rule…',
        errorTitle: 'The rule could not be tested',
        refused: {
            title: 'Event rule cannot be dry-run',
            reason: (reason: string): string => `Reason: ${reason}`,
            manualPath: (path: string): string => `Manual path: ${path}`,
            fallback:
                'Event rules are delivered from the event dispatcher and have no stored signal series to preview. Save the rule and wait for or trigger its event instead.',
        },
        savedPreviewFallbackTitle: 'Test preview',
        savedPreviewTitle: (name: string): string => `Test result — ${name}`,
        savedPreviewDescription:
            'Saved rule evaluated against current signals without saving, dispatching or changing rule state. The test run is persisted in history.',
        close: 'Close',
        fields: {
            mode: 'Mode',
            evaluatedAt: 'Evaluated',
            ruleEnabled: 'Rule enabled',
            subjects: 'Subjects',
            held: 'Held',
            firing: 'Firing',
            wouldFire: 'Would fire',
            conditionSince: 'Condition since',
            missing: 'Missing data',
            notChecked: 'Not checked',
        },
        modes: {
            saved: 'Saved rule',
            draft: 'Draft',
        },
        verdict: {
            disabled: 'Disabled — would not fire',
            wouldFire: 'Would fire',
            incomplete: 'Incomplete — some sources not checked',
            missing: 'No data — cannot tell',
            held: 'Held — not firing yet',
            clear: 'Would not fire',
            disabledDetail:
                'The rule is disabled, so a dry-run reports wouldFire=false.',
            wouldFireDetail:
                'The rule would fire if saved or evaluated with these signals.',
            firingOnly: 'Firing — wouldFire is false',
            firingOnlyDetail:
                'The conditions are firing, but the rule would not dispatch with this payload.',
            incompleteDetail:
                'Some sources were not checked; the result is incomplete, not clear.',
            missingDetail:
                'A readable source had no fresh value; this is no-data, not a clear result.',
            heldDetail:
                'Every enabled condition holds, but at least one duration has not elapsed.',
            clearDetail: 'Every enabled condition was checked and none holds.',
        },
        disabledNoticeTitle: 'Rule disabled',
        disabledNotice:
            'A disabled rule never reports wouldFire=true, even when its conditions hold.',
        notCheckedTitle: 'Some sources were not checked',
        notCheckedIntro:
            'These sources could not be read. Treat affected conditions as unknown/incomplete, never as clear.',
        missingTitle: 'Missing data',
        missingIntro:
            'These signal keys were readable but had no fresh value; this is no-data, not a clear result.',
        noSubjects: 'No subject matched this rule scope.',
        subject: {
            missing: (keys: string): string => `Missing data: ${keys}`,
            notChecked: (source: string, reason: string): string =>
                `Not checked (${source}): ${reason}`,
        },
        condition: {
            disabled: 'Disabled',
            notChecked: 'Not checked',
            missing: 'No data',
            firing: 'Firing',
            held: 'Held',
            cleared: 'Not holding',
            heldLabel: 'Held',
            firingLabel: 'Firing',
            missingLabel: 'Missing',
            lastValueLabel: 'Last value',
            sinceLabel: 'Since',
            notCheckedDetail: (source: string, reason: string): string =>
                `Not checked (${source}): ${reason}`,
        },
        subjectCount: (count: number): string =>
            `${String(count)} ${count === 1 ? 'subject' : 'subjects'}`,
        notCheckedCount: (count: number): string =>
            `${String(count)} not checked`,
    },
    evaluator: {
        title: 'Evaluator',
        description:
            'The background worker that turns signal rules into incidents. This panel shows the persisted heartbeat; reading this page never evaluates or dispatches.',
        health: {
            healthy: {
                word: 'Healthy',
                detail: (interval: number): string =>
                    `Last success is within twice the ${String(interval)}s interval.`,
            },
            stale: {
                word: 'Stale',
                detail: (interval: number): string =>
                    `Last success is older than twice the ${String(interval)}s interval; the persisted snapshot is stale.`,
            },
            never: {
                word: 'Never succeeded',
                detail: 'No successful evaluation has been recorded; nothing here proves alerts are being evaluated.',
            },
            error: {
                word: 'Error',
                detail: 'The last evaluation failed; the error stays until the next success.',
            },
            invalidDetail:
                'The last success timestamp could not be read; treat the snapshot as stale.',
        },
        lease: {
            running: 'Running now',
            notRunning: 'Not running now',
        },
        fields: {
            lastRun: 'Last run',
            lastSuccess: 'Last success',
            interval: 'Interval',
            evaluated: 'Evaluated rules',
            activeMatches: 'Active matches',
            intervalValue: (seconds: number): string => `${String(seconds)}s`,
            evaluatedValue: (count: number): string => String(count),
            activeMatchesValue: (count: number): string => String(count),
        },
        lastErrorTitle: 'Last evaluation failed',
        lastError: (message: string): string =>
            `Last evaluation failed: ${message}`,
        notCheckedTitle: 'Some sources were not checked',
        notCheckedIntro:
            'The last successful evaluation could not read these sources. Rules that depend on them are incomplete, not clear.',
        notCheckedLine: (
            source: string,
            reason: string,
            count: number
        ): string =>
            `${source} — ${reason} (${String(count)} ${count === 1 ? 'entry' : 'entries'})`,
        notCheckedRefs: (refs: string): string => `Affected: ${refs}`,
        unscoped: 'unscoped',
        legacy: {
            title: 'Platform sources not checked',
            note: 'Platform-derived alerts may be incomplete; metric-condition rules are unaffected.',
            notChecked: 'not checked',
            denied: 'denied',
        },
    },
    history: {
        title: 'Rule history',
        description:
            'Persisted match evaluations and dry-run test runs, newest first. This is a saved snapshot, not a live evaluation; use Refresh to re-read.',
        refresh: 'Refresh',
        what: 'rule history',
        meta: (matches: number, runs: number): string =>
            `${String(matches)} matches · ${String(runs)} test runs`,
        filters: {
            rule: 'Rule',
            source: 'Source',
            allRules: 'All rules',
            allSources: 'All sources',
        },
        matchesTitle: 'Recent match history',
        matchesDescription:
            'Match rows persisted by the evaluator tick. A pending match holds but has not fired yet.',
        matchesCaption: 'Recent rule match history',
        matchWhat: 'match history',
        matchesEmptyTitle: 'No match history',
        matchesEmptyHint:
            'The evaluator has not persisted any match evaluation yet.',
        matchColumns: {
            time: 'Time',
            rule: 'Rule',
            scope: 'Scope',
            severity: 'Severity',
            source: 'Source',
            condition: 'Condition',
            subject: 'Subject',
            state: 'State',
            message: 'Message',
        },
        matchState: {
            fired: 'Fired',
            pending: 'Pending',
        },
        testRunsTitle: 'Recent test runs',
        testRunsDescription:
            'Dry-run and test preview runs persisted with their result and any sources that were not checked.',
        testRunsEmptyTitle: 'No test runs',
        testRunsEmptyHint:
            'Use Test preview in the rule editor or Test saved rule on a row to evaluate a rule against current signals.',
        runColumns: {
            mode: 'Mode',
            actor: 'Actor',
            wouldFire: 'Verdict',
            notChecked: 'Not checked',
        },
        runMode: {
            saved: 'Saved',
            draft: 'Draft',
        },
        runActorUnknown: 'Unknown actor',
        runNotCheckedNone: 'None',
        runNotCheckedCount: (count: number): string =>
            `${String(count)} not checked`,
        runId: (id: string): string => `Run ${id}`,
    },
} as const
