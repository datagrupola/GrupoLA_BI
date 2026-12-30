import { cents, summarize, validate } from "./larousse.mjs";
import { isCommercialRow, isPacasRow, PACAS_ID, PACAS_HISTORY_START } from "./pacas-commercial.mjs";
import {
  normalizeCoverage, obligationCoverage,
  comparableCohort, dateEligibility, branchStart, validCoverageDate,
} from "./larousse-coverage.mjs";
export const REPORTABLE = new Set([
  "APPROVED",
  "PENDING_REVIEW",
  "CORRECTION_REQUESTED",
]);
export const units = (value) =>
  typeof value === "string" && /^\d{1,12}$/.test(value) ? BigInt(value) : null;
export const roundRatio = (numerator, denominator) =>
  denominator > 0n ? (numerator + denominator / 2n) / denominator : null;
export function percent(numerator, denominator) {
  if (numerator === null || denominator === null || denominator <= 0n)
    return "No disponible";
  const value = roundRatio(numerator * 10000n, denominator);
  return (
    (value / 100n).toString() +
    "." +
    (value % 100n).toString().padStart(2, "0") +
    "%"
  );
}
export function validateCommercial(data, month, branch) {
  if (data?.schema !== "finance-bi-commercial-v2")
    throw Error("INVALID_VERSION");
  const base = validate(
    { ...data, schema: "finance-bi-cuts-v1" },
    month,
    branch,
  );
  const selected = new Set(
    base.branches.filter((b) => !branch || b.id === branch).map((b) => b.id),
  );
  if (!Array.isArray(data.targets) || data.targets.length !== selected.size)
    throw Error("INVALID_TARGET_COVERAGE");
  const targets = data.targets.map((t) => {
    if (
      !selected.delete(t.branch_id) ||
      (t.amount !== null && cents(t.amount) === null)
    )
      throw Error("INVALID_TARGET");
    return {
      branch_id: t.branch_id,
      amount: t.amount,
      updated_at: t.updated_at,
    };
  });
  const rows = base.rows.map((row, i) => {
    const raw = data.rows[i];
    if (
      ![null, "OPS", "APPSHEET"].includes(raw.source_kind) ||
      typeof raw.historical !== "boolean" ||
      raw.historical !==
        (raw.source_kind === "APPSHEET" ||
          row.state === "HISTORICO_SIN_REVISAR") ||
      (raw.historical && row.net_sales !== null)
    )
      throw Error("INVALID_PROVENANCE");
    for (const key of ["tickets", "footfall", "pieces"])
      if (raw[key] !== null && units(raw[key]) === null)
        throw Error("INVALID_ACTIVITY");
    return {
      ...row,
      source_kind: raw.source_kind,
      historical: raw.historical,
      tickets: raw.tickets,
      footfall: raw.footfall,
      pieces: raw.pieces,
    };
  });
  return { ...base, schema: data.schema, rows, targets };
}
export function validateCommercialV3(data,month,branch) {
  if(data?.schema!=="finance-bi-commercial-v3")
    throw Error("INVALID_VERSION");

  const base=validateCommercial({
    ...data,schema:"finance-bi-commercial-v2",
  },month,branch);

  if(base.branches.some(b=>
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(b.id)))
    throw Error("INVALID_SOURCE");

  return {
    ...base,
    schema:data.schema,
    branches:base.branches.map((b,i)=>
      normalizeCoverage({...data.branches[i],...b})),
  };
}

export function sumUnits(rows, key) {
  let value = 0n,
    known = 0;
  for (const row of rows) {
    const n = units(row[key]);
    if (n !== null) {
      value += n;
      known++;
    }
  }
  return {
    value: known === rows.length ? value : null,
    known,
    count: rows.length,
  };
}
export function commercialMetrics(rows, targets) {
  const commercial = rows.filter(isCommercialRow);
  const ops = commercial.filter(r=>!isPacasRow(r));
  const hasPacas = targets.some(t=>t.branch_id===PACAS_ID)||commercial.some(isPacasRow);
  const sales = summarize(commercial),
    tickets = sumUnits(ops, "tickets"),
    footfall = sumUnits(ops, "footfall"),
    pieces = sumUnits(ops, "pieces");
  const activityNet=summarize(ops).net;
  if(hasPacas&&!ops.length){tickets.value=null;pieces.value=null;footfall.value=null;}
  // Ratios use sums from exactly the same non-historical OPS cohort.
  const conversion = ratioHundredths(
    tickets.value === null ? null : tickets.value * 100n,
    footfall.value,
  );
  const piecesPerTicket = ratioHundredths(pieces.value, tickets.value);
  const complete =
    rows.length > 0 &&
    commercial.length === rows.length &&
    sales.net !== null &&
    targets.length > 0 &&
    targets.every((t) => commercial.some((r) => r.branch_id === t.branch_id));
  const targetKnown = targets.filter((t) => cents(t.amount) !== null).length;
  const target =
    targets.length > 0 && targetKnown === targets.length
      ? targets.reduce((s, t) => s + cents(t.amount), 0n)
      : null;
  const fullNet = complete ? sales.net : null;
  const remaining =
    fullNet !== null && target !== null && target > 0n
      ? target > fullNet
        ? target - fullNet
        : 0n
      : null;
  const average =
    ops.length > 0 &&
    activityNet !== null &&
    tickets.value !== null &&
    tickets.value > 0n
      ? roundRatio(activityNet, tickets.value)
      : null;
  return {
    commercial,
    sales,
    complete,
    fullNet,
    target,
    targetKnown,
    tickets,
    average,
    remaining,
    footfall,
    pieces,
    conversion,
    piecesPerTicket,
    historical: rows.filter((r) => r.historical),
    confirmed: summarize(rows.filter((r) => r.state === "APPROVED" && !isPacasRow(r))),
  };
}


/** Only the completeness notices may ignore a branch with no closed obligations. */
export function hasIncompleteReportedSales(rows, targets, coverage, metrics = commercialMetrics(rows, targets), obligations) {
  if (!coverage?.through || !targets.length) return !metrics.complete;
  obligations ??= obligationCoverage(rows, targets.map(t => t.branch_id),
    coverage.month + "-01", coverage.through, coverage);
  if (obligations.knownMissingPairs > 0) return true;
  if (metrics.complete) return false;
  if (metrics.commercial.length !== rows.length || metrics.sales.net === null) return true;
  const absent = targets.filter(t => !metrics.commercial.some(r => r.branch_id === t.branch_id));
  if (!absent.length || absent.some(t => {
    const start = branchStart(coverage, t.branch_id);
    return start == null || start <= coverage.through;
  })) return true;
  return obligations.expectedPairs === null;
}

/**
 * Goal progress has its own population: exclude verified pre-effective cuts
 * without changing reported sales, activity, participation or target amounts.
 * Unknown vigencia retains the existing completeness rules.
 */
export function commercialGoalMetrics(rows, targets, coverage) {
  const reported = commercialMetrics(rows, targets);
  if (!coverage) return {
    fullNet: reported.fullNet,
    target: reported.target,
    remaining: reported.remaining,
  };

  const eligibleRows = rows.filter(row =>
    dateEligibility(coverage, row.branch_id, row.date) !== false
  );

  // A branch not yet required must not block otherwise comparable progress.
  // Its original monthly target remains part of the denominator.
  const requiredTargets = targets.filter(target => {
    const start = branchStart(coverage, target.branch_id);
    return start === undefined || start === null ||
      (coverage.through !== null && start <= coverage.through) ||
      eligibleRows.some(row => row.branch_id === target.branch_id &&
        isCommercialRow(row));
  });

  const { fullNet: eligibleNet } = commercialMetrics(eligibleRows, requiredTargets);
  const pacasRequired=requiredTargets.some(t=>t.branch_id===PACAS_ID);
  const pacasCoverage=pacasRequired?obligationCoverage(rows,[PACAS_ID],coverage.month+"-01",coverage.through,coverage):null;
  const fullNet=pacasCoverage&&(pacasCoverage.knownMissingPairs>0||pacasCoverage.unknownIds.length)?null:eligibleNet;
  const target = reported.target;
  const remaining = fullNet !== null && target !== null && target > 0n
    ? target > fullNet ? target - fullNet : 0n
    : null;

  return { fullNet, target, remaining };
}

/** Only the global card uses a matched cohort of positive, usable targets.
 * The historical consolidated and branch calculations remain unchanged.
 */
export function commercialGoalDisplayMetrics(rows, targets, coverage, branch = "") {
  const positive = targets.filter(t => (cents(t.amount) ?? 0n) > 0n);
  if (branch) return commercialGoalMetrics(rows, targets, coverage);
  const scopedGoal = selected => {
    const ids = new Set(selected.map(t => t.branch_id));
    return commercialGoalMetrics(rows.filter(r => ids.has(r.branch_id)), selected, coverage);
  };
  let selected = positive;
  let goal = positive.length === targets.length
    ? commercialGoalMetrics(rows, targets, coverage) : scopedGoal(selected);
  let pacasExcluded = false;
  if (goal.remaining === null && selected.some(t => t.branch_id === PACAS_ID)) {
    // Preserve the separate-source fallback only when Finance's entire
    // positive-target cohort can be certified under the original rules.
    const finance = selected.filter(t => t.branch_id !== PACAS_ID);
    const fallback = scopedGoal(finance);
    if (fallback.remaining !== null) {
      selected = finance;
      goal = fallback;
      pacasExcluded = true;
    }
  }
  if (goal.remaining === null)
    return positive.length < targets.length
      ? { ...goal, metaCount: positive.length, total: targets.length } : goal;
  return selected.length < targets.length
    ? { ...goal, provisional: true, included: selected.length, total: targets.length, pacasExcluded }
    : goal;
}

/**
 * Decimal division rounded half-up to 2 places, returned as integer hundredths.
 * Callers may scale the numerator by 100n to represent a percentage.
 * Missing values or a zero denominator never become a numeric zero.
 */
export function ratioHundredths(numerator, denominator) {
  return numerator === null || denominator === null || denominator <= 0n
    ? null
    : roundRatio(numerator * 100n, denominator);
}
export function formatHundredths(value, suffix = "") {
  return value === null
    ? "No disponible"
    : (value / 100n).toString() + "." +
        (value % 100n).toString().padStart(2, "0") + suffix;
}
function daysInMonth(month) {
  if (typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))
    return null;
  const [year, mon] = month.split("-").map(Number);
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}
function eligibleDate(date, month) {
  const days = daysInMonth(month);
  if (days === null || typeof date !== "string" ||
      !/^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(date) ||
      !date.startsWith(month + "-")) return false;
  const day = Number(date.slice(-2));
  return day >= 1 && day <= days;
}
/**
 * Latest month-wide report date, across all branches.
 * Uses only current reportable OPS cuts: historic AppSheet reports do not set
 * the clock for an OPS-net forecast.
 */
export function commercialCutoffDate(rows, month, coverage) {
  let latest = null;
  for (const row of rows) {
    if (!isCommercialRow(row) || !eligibleDate(row.date, month)) continue;
    // Known pre-effective reports never advance the global commercial clock.
    if (coverage && dateEligibility(coverage, row.branch_id, row.date) === false)
      continue;
    if (latest === null || row.date > latest) latest = row.date;
  }
  return latest;
}
/**
 * Finance commercial adaptation of the legacy Sheets method:
 * projected close = selected OPS net * natural days in month / last GLOBAL
 * reported calendar day, with half-up cent precision.
 *
 * Distinct-date observed daily rhythm is independent of this global divisor.
 * Both refuse incomplete / non-comparable selected populations. The calendar
 * coverage figure is diagnostic only; it does NOT certify operating days.
 */
export function commercialProjection(rows, targets, month, globalDate, coverage, useClosedDays = false) {
  if(coverage){
    const ids=targets.map(t=>t.branch_id);
    const obligations=obligationCoverage(
      rows,ids,month+"-01",coverage.through,coverage,
    );

    const cohort=comparableCohort(ids,coverage);

    const selected=new Set(cohort.ids);
    const pacasMissing=obligations.missing.some(pair=>pair.branch_id===PACAS_ID);
    const onlyPacasMissing=pacasMissing && selected.has(PACAS_ID) &&
      !obligations.unknownIds.length && obligations.missing.every(pair=>pair.branch_id===PACAS_ID);
    const provisionalReason="Proyección provisional con ventas registradas; faltan registros de Pacas.";
    // The exception never grants comparability to future or malformed dates.
    const provisionalDateReason=onlyPacasMissing && (
      !validCoverageDate(coverage.today) || !eligibleDate(coverage.through,month) ||
      coverage.through>=coverage.today || !eligibleDate(globalDate,month) ||
      globalDate>coverage.today || rows.some(r=>selected.has(r.branch_id) &&
        (!eligibleDate(r.date,month) || r.date>coverage.today))
    ) ? "Fechas no válidas para proyectar las ventas registradas." : null;

    const comparableRows=rows.filter(r=>
      selected.has(r.branch_id) &&
      dateEligibility(coverage,r.branch_id,r.date)===true
    );

    const comparableTargets=targets.filter(t=>
      selected.has(t.branch_id));

    // Keep observed rhythm and global report date independent of the projection window.
    const result=commercialProjection(
      comparableRows,comparableTargets,month,globalDate,
    );

    const first = month + "-01";
    const hasStartedMidmonth = ids.some(id => {
      const start = branchStart(coverage, id);
      return start > first && start.slice(0, 7) === month && start <= coverage.today;
    });
    const hasPacasHistoryMonth = month === PACAS_HISTORY_START.slice(0,7) &&
      ids.includes(PACAS_ID) && branchStart(coverage,PACAS_ID) === PACAS_HISTORY_START;
    if (selected.size && (useClosedDays || hasStartedMidmonth || hasPacasHistoryMonth)) {
      const through = coverage.through;
      const closedDay = Number(through.slice(-2));
      let projectedNet = 0n;
      let reason = provisionalDateReason || (obligations.knownMissingPairs && !onlyPacasMissing ? (ids.includes(PACAS_ID)?"Faltan registros exigibles para proyectar.":"Faltan cortes exigibles para proyectar.") : null);
      for (const target of comparableTargets) {
        if (reason) break;
        const id = target.branch_id;
        const closedRows = comparableRows.filter(r => r.branch_id === id && r.date <= through);
        const { fullNet } = commercialMetrics(closedRows, [target]);
        if (fullNet === null) {
          reason = "Venta neta no comparable en los días cerrados.";
          break;
        }
        const start = branchStart(coverage, id);
        const startDay = start > first ? Number(start.slice(-2)) : 1;
        const elapsed = closedDay - startDay + 1;
        const remaining = result.daysInMonth - closedDay;
        projectedNet += fullNet + roundRatio(fullNet * BigInt(remaining), BigInt(elapsed));
      }
      const provisional=onlyPacasMissing&&!reason;
      return {
        ...result, ...obligations, projectionThrough: through,
        projectedNet: reason ? null : projectedNet,
        projectionReason: reason || (provisional?provisionalReason:null),
        ...(provisional?{projectionProvisional:true}:{}),
        dataComparable: !reason,
      };
    }

    // Preserve the existing natural-day/global-cutoff formula for ordinary months.
    // A Pacas-only gap needs at least one comparable closed-day sale, including an explicit zero.
    const closedPacasRows=comparableRows.filter(r=>r.branch_id===PACAS_ID&&r.date<=coverage.through);
    const pacasGapReason=pacasMissing && (!onlyPacasMissing
      ? "Faltan cortes exigibles para proyectar."
      : commercialMetrics(closedPacasRows,comparableTargets.filter(t=>t.branch_id===PACAS_ID)).fullNet===null
        ? "Venta neta de Pacas no comparable en los días cerrados." : null);
    const reason=cohort.reason||provisionalDateReason||pacasGapReason||null;
    const projectedNet=reason?null:result.projectedNet;
    const provisional=onlyPacasMissing&&projectedNet!==null;
    return {
      ...result,
      ...obligations,
      projectedNet,
      dataComparable:!reason&&result.dataComparable,
      projectionReason:reason||(provisional?provisionalReason:null),
      ...(provisional?{projectionProvisional:true}:{}),
    };
  }

  const metrics = commercialMetrics(rows, targets);
  const days = daysInMonth(month);
  const currentDate = commercialCutoffDate(rows, month);
  const validGlobalDate = eligibleDate(globalDate, month) ? globalDate : null;
  const reportedDates = new Set(metrics.commercial.map((row) => row.date)).size;
  const knownPopulation = metrics.commercial.length > 0 &&
    metrics.commercial.length === rows.length &&
    metrics.sales.net !== null;
  // Match commercialMetrics' selected-branch coverage, not calendar coverage.
  const branchesCovered = targets.every((t) =>
    metrics.commercial.some((r) => r.branch_id === t.branch_id));
  const cutoffDay = validGlobalDate === null ? null : Number(validGlobalDate.slice(-2));
  const globalContainsScope = currentDate === null || validGlobalDate === null ||
    currentDate <= validGlobalDate;
  const projectedNet = knownPopulation && branchesCovered && globalContainsScope &&
    days !== null && cutoffDay !== null
    ? roundRatio(metrics.sales.net * BigInt(days), BigInt(cutoffDay))
    : null;
  const observedDaily = knownPopulation && reportedDates > 0
    ? roundRatio(metrics.sales.net, BigInt(reportedDates))
    : null;
  const countedPairs = new Set(metrics.commercial.map(
    (row) => row.branch_id + "|" + row.date,
  )).size;
  const expectedPairs = cutoffDay === null ? null : targets.length * cutoffDay;
  return {
    projectedNet,
    observedDaily,
    globalDate: validGlobalDate,
    scopedDate: currentDate,
    daysInMonth: days,
    cutoffDay,
    reportedDates,
    countedPairs,
    expectedPairs,
    dataComparable: knownPopulation,
  };
}
