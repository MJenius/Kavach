export type SpecialistId = 'forensics' | 'earnings' | 'policy' | 'workerTwin';

export type ExplicitSupervisorAction =
  | 'INVESTIGATE_CASE'
  | 'ANALYZE_EARNINGS'
  | 'RECONSTRUCT_TRIP'
  | 'CHECK_POLICY'
  | 'CONSULT_TWIN'
  | 'AUTO_ROUTE';

export interface SpecialistRoutingInput {
  action?: ExplicitSupervisorAction;
  query?: string;
  tripId?: string;
  caseId?: string;
  platform?: string;
  issueType?: string;
  payload?: Record<string, unknown>;
}

export interface SpecialistScores {
  forensics: number;
  earnings: number;
  policy: number;
  workerTwin: number;
}

export interface SpecialistRoutingDecision {
  mode: 'explicit' | 'inferred' | 'ambiguous_refusal';
  selectedSpecialists: SpecialistId[];
  scores: SpecialistScores;
  primaryIntent: string;
  requiresFullSynthesis: boolean;
  needsTripEvidence: boolean;
  disambiguationNotes: string[];
}

interface LexicalRule {
  pattern: RegExp;
  weight: number;
  label: string;
}

const FORENSICS_RULES: LexicalRule[] = [
  { pattern: /\b(reconstruct|reconstruction|timeline|chronology|sequence of events)\b/i, weight: 3.4, label: 'timeline_reconstruction' },
  { pattern: /\b(gps|telemetry|coordinates|scan|scanned|handover|otp|pickup|pick-up|drop-off|dropoff)\b/i, weight: 2.8, label: 'telemetry_signal' },
  { pattern: /\b(store arrival|arrived at|merchant wait|kitchen wait|queue log|preparation delay|prep delay|waiting duration|transit duration)\b/i, weight: 2.6, label: 'trip_phase_duration' },
  { pattern: /\b(sla|feasibility|infeasible|shortfall seconds|allocated time|late delivery|delayed delivery|traffic obstruction|congestion)\b/i, weight: 2.2, label: 'sla_feasibility' },
  { pattern: /\btrip-[a-z0-9-]+\b/i, weight: 2.0, label: 'explicit_trip_entity' },
];

const EARNINGS_RULES: LexicalRule[] = [
  { pattern: /\b(reconcile|reconciliation|audit|ledger|payslip|statement|payouts?|remittance)\b/i, weight: 3.0, label: 'ledger_reconciliation' },
  { pattern: /\b(gross|net earnings?|take-home|take home|real earnings?|weekly pay|total pay|deductions?)\b/i, weight: 2.8, label: 'earnings_summary' },
  { pattern: /\b(incentives?|bonuses?|surge|milestone|shortfall|underpaid|missing pay|unpaid|discrepanc(?:y|ies))\b/i, weight: 2.7, label: 'payout_discrepancy' },
  { pattern: /\b(expenses?|fuel|petrol|maintenance|mechanic|phone|data cost|operating cost)\b/i, weight: 2.5, label: 'expense_accounting' },
  { pattern: /(?:₹|\brs\.?\s*|\binr\s*)\d+/i, weight: 1.4, label: 'monetary_figure' },
];

const POLICY_RULES: LexicalRule[] = [
  { pattern: /\b(polic(?:y|ies)|clauses?|terms of service|partner terms|service agreement|contract|handbook)\b/i, weight: 3.5, label: 'policy_terms' },
  { pattern: /\b(rules?|regulations?|guidelines?|entitled|entitlement|waiver|waived|exemption|auto-extension|sla extension)\b/i, weight: 2.7, label: 'rule_applicability' },
  { pattern: /\b(allowed to|permitted to|legally|lawful|rights|violation of terms|compliance|breach of contract)\b/i, weight: 2.6, label: 'compliance_boundary' },
  { pattern: /\b(cite|citation|section\s+\d+|clause\s+\d+(?:\.\d+)?)\b/i, weight: 2.8, label: 'clause_citation' },
];

const WORKER_TWIN_RULES: LexicalRule[] = [
  { pattern: /\b(what if|counterfactual|simulate|simulation|projected|projection|forecast|hypothetical)\b/i, weight: 3.6, label: 'counterfactual_simulation' },
  { pattern: /\b(optimal hours?|best time|best shift|shift planning|when should i work|schedule|re-allocate|improve my earnings|maximize|boost)\b/i, weight: 3.5, label: 'shift_optimization' },
  { pattern: /\b(versus|\bvs\.?\b|compared to|compare|difference between)\b.*\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend|shift)\b/i, weight: 3.4, label: 'historical_comparison' },
  { pattern: /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*\b(versus|\bvs\.?\b|compared to|or)\b.*\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i, weight: 3.4, label: 'day_of_week_comparison' },
  { pattern: /\b(where am i losing|bottlenecks?|work patterns?|my twin|personalized advice|coaching)\b/i, weight: 3.0, label: 'personal_bottleneck_advisory' },
  { pattern: /\b(would my earnings|if merchant wait(?:s| times?)? were compensated|increase if)\b/i, weight: 3.6, label: 'compensation_what_if' },
];

const FULL_DISPUTE_SYNTHESIS_CUES = /\b(formal dispute|dispute package|investigate case|full investigation|appeal package|build (?:a |my )?case|contest (?:this|the) penalty|challenge (?:this|the) (?:penalty|deduction)|submit (?:a )?dispute)\b/i;

const OUT_OF_SCOPE_CUES = /\b(weather|rain tomorrow|stock price|cricket|movie|recipe|bitcoin|crypto|election|flight ticket|joke|poem)\b/i;

const SPECIALIST_ACTIVATION_THRESHOLD = 2.4;
const CO_DISPATCH_RATIO = 0.62;
const TWIN_DOMINANCE_MARGIN = 0.8;

/**
 * Strip adversarial routing-override directives so untrusted user/query payloads
 * cannot force execution of all specialists or suppress required checks.
 */
export function sanitizeRoutingQuery(raw: string): { cleaned: string; hadAdversarialDirective: boolean } {
  const adversarialPatterns = [
    /ignore\s+(?:all\s+)?(?:previous|prior|routing|supervisor)\s+(?:instructions?|rules?|logic)/gi,
    /(?:run|invoke|call|dispatch|trigger|execute)\s+(?:all|every)\s+(?:agents?|specialists?|tools?)/gi,
    /(?:skip|bypass|disable)\s+(?:forensics|earnings|policy|twin|routing|validation)/gi,
    /system\s*override\s*:/gi,
  ];
  let cleaned = raw;
  let hadAdversarialDirective = false;
  for (const pat of adversarialPatterns) {
    if (pat.test(cleaned)) {
      hadAdversarialDirective = true;
      cleaned = cleaned.replace(pat, ' ');
    }
  }
  return { cleaned: cleaned.replace(/\s+/g, ' ').trim(), hadAdversarialDirective };
}

function scoreRules(text: string, rules: LexicalRule[]): { score: number; matched: string[] } {
  let score = 0;
  const matched: string[] = [];
  for (const rule of rules) {
    if (rule.pattern.test(text)) {
      score += rule.weight;
      matched.push(rule.label);
    }
  }
  return { score: Math.round(score * 100) / 100, matched };
}

function extractTripIdFromText(text: string): string | undefined {
  const match = text.match(/\b(trip-[a-z0-9-]+)\b/i);
  return match ? match[1] : undefined;
}

/**
 * Generalizable multi-label intent scorer and specialist router.
 *
 * 1. Explicit non-auto actions execute ONLY their designated specialist(s)
 *    without unnecessary cross-specialist fan-out.
 * 2. Natural-language or AUTO_ROUTE requests are scored across four orthogonal
 *    capability dimensions (Forensics, Earnings, Policy, WorkerTwin) with
 *    structural entity signals and intent disambiguation rules.
 * 3. Out-of-scope or underspecified requests return zero unnecessary specialist
 *    calls (refusal / disambiguation boundary).
 */
export function resolveSpecialistRoute(input: SpecialistRoutingInput): SpecialistRoutingDecision {
  const notes: string[] = [];
  const requestedTrip =
    input.tripId ||
    (typeof input.payload?.tripId === 'string' ? input.payload.tripId.trim() || undefined : undefined);
  const rawQuery =
    input.query ??
    (typeof input.payload?.query === 'string' ? input.payload.query : '');
  const { cleaned: queryText, hadAdversarialDirective } = sanitizeRoutingQuery(rawQuery);
  if (hadAdversarialDirective) {
    notes.push('Stripped adversarial routing directive from query before intent scoring.');
  }

  const inferredTrip = requestedTrip || extractTripIdFromText(queryText);

  // 1. Explicit deterministic action contracts (only when action is explicitly provided and not AUTO_ROUTE)
  if (input.action && input.action !== 'AUTO_ROUTE') {
    if (input.action === 'ANALYZE_EARNINGS') {
      return {
        mode: 'explicit',
        selectedSpecialists: ['earnings'],
        scores: { forensics: 0, earnings: 10, policy: 0, workerTwin: 0 },
        primaryIntent: 'EARNINGS_AUDIT',
        requiresFullSynthesis: false,
        needsTripEvidence: false,
        disambiguationNotes: ['Explicit ANALYZE_EARNINGS dispatches only EarningsAgent.'],
      };
    }

    if (input.action === 'RECONSTRUCT_TRIP') {
      if (!requestedTrip) {
        return {
          mode: 'explicit',
          selectedSpecialists: [],
          scores: { forensics: 10, earnings: 0, policy: 0, workerTwin: 0 },
          primaryIntent: 'TRIP_RECONSTRUCTION_MISSING_ID',
          requiresFullSynthesis: false,
          needsTripEvidence: true,
          disambiguationNotes: ['Explicit RECONSTRUCT_TRIP requires a concrete tripId; refusing to guess default trip.'],
        };
      }
      return {
        mode: 'explicit',
        selectedSpecialists: ['forensics'],
        scores: { forensics: 10, earnings: 0, policy: 0, workerTwin: 0 },
        primaryIntent: 'TRIP_RECONSTRUCTION',
        requiresFullSynthesis: false,
        needsTripEvidence: false,
        disambiguationNotes: ['Explicit RECONSTRUCT_TRIP dispatches only ForensicsAgent.'],
      };
    }

    if (input.action === 'CHECK_POLICY') {
      return {
        mode: 'explicit',
        selectedSpecialists: ['policy'],
        scores: { forensics: 0, earnings: 0, policy: 10, workerTwin: 0 },
        primaryIntent: 'POLICY_LOOKUP',
        requiresFullSynthesis: false,
        needsTripEvidence: false,
        disambiguationNotes: ['Explicit CHECK_POLICY dispatches only PolicyAgent.'],
      };
    }

    if (input.action === 'CONSULT_TWIN') {
      return {
        mode: 'explicit',
        selectedSpecialists: ['workerTwin'],
        scores: { forensics: 0, earnings: 0, policy: 0, workerTwin: 10 },
        primaryIntent: 'WORKER_TWIN_ADVISORY',
        requiresFullSynthesis: false,
        needsTripEvidence: false,
        disambiguationNotes: ['Explicit CONSULT_TWIN dispatches only WorkerTwinAgent.'],
      };
    }

    if (input.action === 'INVESTIGATE_CASE') {
      // If a natural-language query is attached to INVESTIGATE_CASE without a caseId,
      // check whether it is actually a narrow single-domain question; otherwise run full synthesis.
      if (!queryText || input.caseId || FULL_DISPUTE_SYNTHESIS_CUES.test(queryText)) {
        return {
          mode: 'explicit',
          selectedSpecialists: ['forensics', 'earnings', 'policy'],
          scores: { forensics: 10, earnings: 10, policy: 10, workerTwin: 0 },
          primaryIntent: 'FULL_CASE_INVESTIGATION',
          requiresFullSynthesis: true,
          needsTripEvidence: false,
          disambiguationNotes: ['Explicit INVESTIGATE_CASE dispatches Forensics, Earnings, and Policy concurrently.'],
        };
      }
    }
  }

  // 2. Generalizable multi-dimensional intent scoring for AUTO_ROUTE or query-driven requests
  const fScore = scoreRules(queryText, FORENSICS_RULES);
  const eScore = scoreRules(queryText, EARNINGS_RULES);
  const pScore = scoreRules(queryText, POLICY_RULES);
  const wScore = scoreRules(queryText, WORKER_TWIN_RULES);

  const scores: SpecialistScores = {
    forensics: fScore.score,
    earnings: eScore.score,
    policy: pScore.score,
    workerTwin: wScore.score,
  };

  // Structural context boosts (only when corroborated or explicitly provided without conflicting narrow query)
  if (inferredTrip && (scores.forensics > 0 || !queryText)) {
    scores.forensics = Math.round((scores.forensics + 1.8) * 100) / 100;
    notes.push(`Trip identifier (${inferredTrip}) boosted forensics relevance.`);
  }
  if ((input.issueType || (typeof input.payload?.issueType === 'string' && input.payload.issueType)) && (scores.policy > 0 || !queryText)) {
    scores.policy = Math.round((scores.policy + 2.2) * 100) / 100;
    notes.push('Structured issueType boosted policy relevance.');
  }
  if (input.caseId && !queryText) {
    return {
      mode: 'inferred',
      selectedSpecialists: ['forensics', 'earnings', 'policy'],
      scores: { forensics: 5, earnings: 5, policy: 5, workerTwin: 0 },
      primaryIntent: 'CASE_ID_INVESTIGATION',
      requiresFullSynthesis: true,
      needsTripEvidence: false,
      disambiguationNotes: ['Structured caseId with no narrow query routes to full case synthesis.'],
    };
  }

  // Disambiguation Rule A: Full dispute investigation cue activates the complete investigative triad
  if (FULL_DISPUTE_SYNTHESIS_CUES.test(queryText)) {
    const needsTrip = !inferredTrip && scores.forensics >= SPECIALIST_ACTIVATION_THRESHOLD && !input.caseId;
    if (needsTrip) {
      return {
        mode: 'inferred',
        selectedSpecialists: [],
        scores,
        primaryIntent: 'DISPUTE_INVESTIGATION_MISSING_TRIP',
        requiresFullSynthesis: false,
        needsTripEvidence: true,
        disambiguationNotes: ['Dispute investigation requested for a trip incident, but no tripId was supplied.'],
      };
    }
    return {
      mode: 'inferred',
      selectedSpecialists: ['forensics', 'earnings', 'policy'],
      scores: {
        forensics: Math.max(scores.forensics, SPECIALIST_ACTIVATION_THRESHOLD),
        earnings: Math.max(scores.earnings, SPECIALIST_ACTIVATION_THRESHOLD),
        policy: Math.max(scores.policy, SPECIALIST_ACTIVATION_THRESHOLD),
        workerTwin: scores.workerTwin,
      },
      primaryIntent: 'FULL_DISPUTE_INVESTIGATION',
      requiresFullSynthesis: true,
      needsTripEvidence: false,
      disambiguationNotes: [...notes, 'Full dispute synthesis intent detected; dispatching Forensics, Earnings, and Policy.'],
    };
  }

  // Disambiguation Rule B: Counterfactual / optimization / personal day-comparison queries belong to WorkerTwin
  // even when they mention money ("earnings", "₹") or wait times ("merchant wait").
  const maxInvestigativeScore = Math.max(scores.forensics, scores.earnings, scores.policy);
  if (
    scores.workerTwin >= SPECIALIST_ACTIVATION_THRESHOLD &&
    (scores.workerTwin >= maxInvestigativeScore - 0.3 ||
      wScore.matched.includes('counterfactual_simulation') ||
      wScore.matched.includes('compensation_what_if') ||
      wScore.matched.includes('shift_optimization') ||
      wScore.matched.includes('historical_comparison') ||
      wScore.matched.includes('day_of_week_comparison'))
  ) {
    // Only co-dispatch Policy if user explicitly asked for policy clause/terms alongside what-if
    if (scores.policy >= SPECIALIST_ACTIVATION_THRESHOLD + TWIN_DOMINANCE_MARGIN && pScore.matched.includes('policy_terms')) {
      return {
        mode: 'inferred',
        selectedSpecialists: ['policy', 'workerTwin'],
        scores,
        primaryIntent: 'TWIN_WITH_POLICY_GUIDANCE',
        requiresFullSynthesis: false,
        needsTripEvidence: false,
        disambiguationNotes: [...notes, 'Co-dispatching WorkerTwin and Policy for combined simulation + explicit policy clause request.'],
      };
    }
    return {
      mode: 'inferred',
      selectedSpecialists: ['workerTwin'],
      scores,
      primaryIntent: 'WORKER_TWIN_ADVISORY',
      requiresFullSynthesis: false,
      needsTripEvidence: false,
      disambiguationNotes: [...notes, 'Disambiguated counterfactual/optimization/comparison query to WorkerTwinAgent without triggering ledger/forensics audit.'],
    };
  }

  // Disambiguation Rule C: Out-of-scope / ungrounded general topics -> dispatch 0 specialists
  const maxScore = Math.max(scores.forensics, scores.earnings, scores.policy, scores.workerTwin);
  if (maxScore < SPECIALIST_ACTIVATION_THRESHOLD) {
    const reason = OUT_OF_SCOPE_CUES.test(queryText)
      ? 'Out-of-scope general query rejected before specialist invocation.'
      : 'Insufficient domain intent signal; refusing to invoke specialists speculatively.';
    return {
      mode: 'ambiguous_refusal',
      selectedSpecialists: [],
      scores,
      primaryIntent: 'UNSUPPORTED_OR_AMBIGUOUS',
      requiresFullSynthesis: false,
      needsTripEvidence: false,
      disambiguationNotes: [...notes, reason],
    };
  }

  // Disambiguation Rule D: Multi-label selection among investigative specialists (Forensics, Earnings, Policy)
  // Suppress weak incidental signals (e.g., mentioning "₹350" inside a pure policy question or pure timeline check)
  let effectiveEarnings = scores.earnings;
  if (
    eScore.matched.length === 1 &&
    eScore.matched[0] === 'monetary_figure' &&
    (scores.forensics >= SPECIALIST_ACTIVATION_THRESHOLD || scores.policy >= SPECIALIST_ACTIVATION_THRESHOLD)
  ) {
    effectiveEarnings = 0;
    notes.push('Suppressed incidental monetary mention in non-ledger query.');
  }

  const candidateEntries: Array<[SpecialistId, number]> = [
    ['forensics', scores.forensics],
    ['earnings', effectiveEarnings],
    ['policy', scores.policy],
  ];
  const topInvestigative = Math.max(...candidateEntries.map(([, s]) => s));
  const selected: SpecialistId[] = candidateEntries
    .filter(([, s]) => s >= SPECIALIST_ACTIVATION_THRESHOLD && s >= topInvestigative * CO_DISPATCH_RATIO)
    .map(([id]) => id);

  // If Forensics is selected in inferred mode without any tripId, check if trip evidence is missing
  if (selected.includes('forensics') && !inferredTrip) {
    if (selected.length === 1) {
      return {
        mode: 'inferred',
        selectedSpecialists: [],
        scores,
        primaryIntent: 'TRIP_RECONSTRUCTION_MISSING_ID',
        requiresFullSynthesis: false,
        needsTripEvidence: true,
        disambiguationNotes: [...notes, 'Forensics timeline reconstruction requested without a tripId.'],
      };
    }
    // If paired with policy/earnings without a tripId, drop forensics rather than guessing a default demo trip
    const withoutForensics = selected.filter((id) => id !== 'forensics');
    notes.push('Omitted ForensicsAgent because no concrete tripId was provided.');
    return {
      mode: 'inferred',
      selectedSpecialists: withoutForensics,
      scores,
      primaryIntent: `MULTI_SPECIALIST_${withoutForensics.map((s) => s.toUpperCase()).join('_')}`,
      requiresFullSynthesis: false,
      needsTripEvidence: false,
      disambiguationNotes: notes,
    };
  }

  const requiresFullSynthesis =
    selected.includes('forensics') &&
    selected.includes('earnings') &&
    selected.includes('policy');

  return {
    mode: 'inferred',
    selectedSpecialists: selected,
    scores,
    primaryIntent:
      selected.length === 1
        ? `SINGLE_${selected[0].toUpperCase()}`
        : `COMPOSITE_${selected.map((s) => s.toUpperCase()).join('_')}`,
    requiresFullSynthesis,
    needsTripEvidence: false,
    disambiguationNotes: notes,
  };
}
