export function validCoverageDate(value) {
  return typeof value === "string" &&
    /^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value+"T00:00:00Z")) &&
    new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
}

export function normalizeCoverage(branch) {
  const known=branch.coverage_status==="KNOWN" &&
    Object.hasOwn(branch,"required_from") &&
    (branch.required_from===null ||
      validCoverageDate(branch.required_from));

  return {
    id:branch.id,
    name:branch.name,
    ...(known
      ? {coverage_status:"KNOWN",required_from:branch.required_from}
      : {coverage_status:"UNAVAILABLE"}),
  };
}

function operationalDate(queriedAt) {
  if (!Number.isFinite(Date.parse(queriedAt))) return null;

  const parts=new Intl.DateTimeFormat("en-CA",{
    timeZone:"America/Mexico_City",
    year:"numeric",month:"2-digit",day:"2-digit",
  }).formatToParts(new Date(queriedAt));

  const part=key=>parts.find(x=>x.type===key).value;
  return part("year")+"-"+part("month")+"-"+part("day");
}

export function completedThrough(month,queriedAt) {
  return closedThrough(month, operationalDate(queriedAt));
}

function closedThrough(month,today) {
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||"") || !today)
    return null;

  const yesterday=new Date(today+"T00:00:00Z");
  yesterday.setUTCDate(yesterday.getUTCDate()-1);

  const end=new Date(Date.UTC(
    Number(month.slice(0,4)),Number(month.slice(5,7)),0
  )).toISOString().slice(0,10);

  const last=yesterday.toISOString().slice(0,10);
  const through=last<end?last:end;

  return through>=month+"-01"?through:null;
}

export function coverageContext(branches,month,queriedAt) {
  const today = operationalDate(queriedAt);
  return {
    branches:(branches||[]).map(normalizeCoverage),
    through:closedThrough(month,today),
    today,
    month,
  };
}

export function branchStart(context,id) {
  const b=context.branches.find(x=>x.id===id);
  return b?.coverage_status==="KNOWN"
    ? b.required_from
    : undefined;
}

export function dateEligibility(context,id,date) {
  const start=branchStart(context,id);
  if(start===undefined)return null;
  return start===null||date>=start;
}

export function dateRange(start,end) {
  if(!validCoverageDate(start)||!validCoverageDate(end)||start>end)
    return [];

  const result=[];
  const cursor=new Date(start+"T00:00:00Z");
  while(cursor.toISOString().slice(0,10)<=end){
    result.push(cursor.toISOString().slice(0,10));
    cursor.setUTCDate(cursor.getUTCDate()+1);
  }
  return result;
}

const reportable=new Set([
  "APPROVED","PENDING_REVIEW","CORRECTION_REQUESTED",
]);

export function obligationCoverage(rows,ids,from,to,context) {
  const selected=[...new Set(ids)];
  const unknownIds=selected.filter(
    id=>branchStart(context,id)===undefined
  );

  const end=context.through===null
    ? null
    : to<context.through?to:context.through;

  const dates=dateRange(from,end);
  const expected=new Set();

  for(const date of dates){
    for(const id of selected){
      if(dateEligibility(context,id,date)===true)
        expected.add(id+"|"+date);
    }
  }

  const observed=new Set(rows.filter(row=>
    row.source_kind==="OPS" &&
    row.historical===false &&
    reportable.has(row.state) &&
    expected.has(row.branch_id+"|"+row.date)
  ).map(row=>row.branch_id+"|"+row.date));

  const missing=[...expected].filter(key=>!observed.has(key))
    .map(key=>{
      const [branch_id,date]=key.split("|");
      return {branch_id,date};
    });

  return {
    expectedPairs:unknownIds.length?null:expected.size,
    knownExpectedPairs:expected.size,
    countedPairs:observed.size,
    knownMissingPairs:missing.length,
    missing,
    unknownIds,
    coverageThrough:end,
  };
}

export function comparableCohort(ids,context) {
  const first=context.month+"-01";
  const active=[];
  const starts=new Set();

  for(const id of ids){
    const start=branchStart(context,id);

    if(start===undefined)
      return {ids:[],reason:"Vigencia comercial no verificable."};

    if(context.through===null||
       (start!==null&&start>context.through))continue;

    active.push(id);
    starts.add(start===null||start<first?first:start);
  }

  if(!active.length)
    return {ids:[],reason:"Sin días comerciales exigibles."};

  if(starts.size>1)
    return {
      ids:active,
      reason:"Sucursales con períodos elegibles distintos.",
    };

  return {ids:active,reason:null};
}

export function mergeCoverageCatalogs(catalogs) {
  const ids=[...new Set(catalogs.flat().map(b=>b.id))];

  return ids.map(id=>{
    const matches=catalogs.map(c=>c.find(b=>b.id===id));
    const base=matches.find(Boolean);
    const verified=matches.every(b=>
      b?.coverage_status==="KNOWN" &&
      Object.hasOwn(b,"required_from") &&
      b.required_from===base.required_from
    );

    return verified
      ? normalizeCoverage(base)
      : {id,name:base.name,coverage_status:"UNAVAILABLE"};
  });
}
