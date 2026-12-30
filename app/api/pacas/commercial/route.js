import { neon } from '@neondatabase/serverless';
import { sessionConfig, verifySessionToken } from '../../../../lib/auth';
import { PACAS_START, PACAS_HISTORY_START, includesPacas, validatePacasCommercial } from '../../../../lib/pacas-commercial.mjs';

export const dynamic='force-dynamic';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
export async function GET(request){
  const token=request.cookies?.get(sessionConfig.cookieName)?.value;
  if(!token||!process.env.SESSION_SECRET||!await verifySessionToken(token,process.env.SESSION_SECRET))
    return reply({error:'Sesión requerida'},401);
  const params=new URL(request.url).searchParams,month=params.get('month');
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||'')||[...params.keys()].some(k=>k!=='month')||params.getAll('month').length!==1)
    return reply({error:'Mes inválido'},400);
  const result={schema:'pacas-commercial-capture-v1',month,rows:[],target:null,history_present:false};
  if(!includesPacas(month))return reply(result);
  try{
    const url=process.env.PACAS_DATABASE_URL;
    if(!url||decodeURIComponent(new URL(url).pathname)!=='/pacas_operativo')throw Error('CONFIG');
    const sql=neon(url);
    const start=month+'-01';
    const rows=await sql`
      WITH history AS (
        SELECT capture_date::text AS date,net_sales::text AS net_sales,
          null::int AS brands,'HISTORY'::text AS origin
        FROM pacas_operativo.sales_history_daily
        WHERE capture_date>=${start}::date AND capture_date<${start}::date+interval '1 month'
          AND capture_date>=${PACAS_HISTORY_START}::date AND capture_date<date '2027-01-01'
      ), captures AS (
        SELECT d.capture_date::text AS date,
          sum(b.sales)::text AS net_sales,count(b.brand)::int AS brands,'CAPTURE'::text AS origin
        FROM pacas_operativo.daily d LEFT JOIN pacas_operativo.brand_daily b USING(capture_date)
        WHERE d.capture_date>=${start}::date AND d.capture_date<${start}::date+interval '1 month'
          AND (d.capture_date>=${PACAS_START}::date OR exists(select 1 from history))
        GROUP BY d.capture_date
      ), reconciled AS (
        SELECT * FROM captures c
        WHERE c.brands=4 OR NOT EXISTS(select 1 from history h where h.date=c.date)
        UNION ALL
        SELECT * FROM history h
        WHERE NOT EXISTS(select 1 from captures c where c.date=h.date and c.brands=4)
      )
      SELECT coalesce((select jsonb_agg(to_jsonb(c) order by c.date) from reconciled c),'[]'::jsonb) AS rows,
        exists(select 1 from history) AS history_present,
        (select target::text from pacas_operativo.monthly_target where period_date=${start}::date) AS target
    `;
    const payload={...result,rows:rows[0].rows,target:rows[0].target,history_present:rows[0].history_present};
    validatePacasCommercial(payload,month);
    return reply(payload);
  }catch{
    return reply({error:'No fue posible consultar Pacas MX.'},502);
  }
}
