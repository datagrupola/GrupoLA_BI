import { sessionConfig,verifySessionToken } from '../../../../lib/auth';
import { validateIncome, validIncomeMonth } from '../../../../lib/larousse-income.mjs';

export const dynamic='force-dynamic';

export async function GET(request) {
  const reply=(d,s=200)=>Response.json(d,{
    status:s,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}
  });
  const cookie=request.cookies?.get(sessionConfig.cookieName)?.value;
  if(!process.env.SESSION_SECRET||!cookie||
     !await verifySessionToken(cookie,process.env.SESSION_SECRET))
    return reply({error:'Sesión requerida'},401);
  const params=new URL(request.url).searchParams;
  const month=params.get('month');
  if(!validIncomeMonth(month)||[...params.keys()].some(k=>k!=='month'||params.getAll(k).length!==1))
    return reply({error:'Filtros inválidos'},400);
  try {
    const url=new URL(process.env.FINANCE_BI_URL);
    const token=process.env.FINANCE_BI_V3_READ_TOKEN;
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
       !/^[a-f0-9]{64}$/.test(token||'')||token===process.env.FINANCE_BI_READ_TOKEN)
      throw Error('CONFIG');
    url.searchParams.set('month',month);
    url.searchParams.set('version','income');
    const r=await fetch(url,{headers:{Authorization:'Bearer '+token},
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('UPSTREAM');
    return reply(validateIncome(await r.json(),month));
  } catch {
    return reply({error:'No fue posible consultar ingresos de Finance.'},502);
  }
}
