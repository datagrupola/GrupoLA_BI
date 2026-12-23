import { neon } from '@neondatabase/serverless';
import { sessionConfig, verifySessionToken } from '../../../../lib/auth';
import { PACAS_START, includesPacas, validatePacasCommercial } from '../../../../lib/pacas-commercial.mjs';

export const dynamic='force-dynamic';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
export async function GET(request){
  const token=request.cookies?.get(sessionConfig.cookieName)?.value;
  if(!token||!process.env.SESSION_SECRET||!await verifySessionToken(token,process.env.SESSION_SECRET))
    return reply({error:'Sesión requerida'},401);
  const params=new URL(request.url).searchParams,month=params.get('month');
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||'')||[...params.keys()].some(k=>k!=='month')||params.getAll('month').length!==1)
    return reply({error:'Mes inválido'},400);
  const result={schema:'pacas-commercial-capture-v1',month,rows:[],target:null};
  if(!includesPacas(month))return reply(result);
  try{
    const url=process.env.PACAS_DATABASE_URL;
    if(!url||decodeURIComponent(new URL(url).pathname)!=='/pacas_operativo')throw Error('CONFIG');
    const sql=neon(url);
    const start=month+'-01';
    const rows=await sql`
      WITH captures AS (
        SELECT d.capture_date::text AS date,d.visits::text AS footfall,
          sum(b.sales)::text AS net_sales,count(b.brand)::int AS brands
        FROM pacas_operativo.daily d LEFT JOIN pacas_operativo.brand_daily b USING(capture_date)
        WHERE d.capture_date>=${start}::date AND d.capture_date>=${PACAS_START}::date
          AND d.capture_date<${start}::date+interval '1 month'
        GROUP BY d.capture_date,d.visits
      )
      SELECT coalesce((select jsonb_agg(to_jsonb(c) order by c.date) from captures c),'[]'::jsonb) AS rows,
        (select target::text from pacas_operativo.monthly_target where period_date=${start}::date) AS target
    `;
    const payload={...result,rows:rows[0].rows,target:rows[0].target};
    validatePacasCommercial(payload,month);
    return reply(payload);
  }catch{
    return reply({error:'No fue posible consultar Pacas MX.'},502);
  }
}
