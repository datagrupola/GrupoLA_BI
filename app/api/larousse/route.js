import { sessionConfig,verifySessionToken } from '../../../lib/auth';
import { validate } from '../../../lib/larousse.mjs';
import { validateCommercial,validateCommercialV3 } from '../../../lib/larousse-commercial.mjs';

export const dynamic='force-dynamic';

export async function GET(request){
 const reply=(d,s=200)=>Response.json(d,{
   status:s,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}
 });
 const cookie=request.cookies?.get(sessionConfig.cookieName)?.value;

 if(!process.env.SESSION_SECRET||!cookie||
    !await verifySessionToken(cookie,process.env.SESSION_SECRET))
   return reply({error:'Sesión requerida'},401);

 const url=new URL(request.url);
 const month=url.searchParams.get('month');
 const branch=url.searchParams.get('branch');
 const version=url.searchParams.get('version');

 if((version!==null&&!['2','3'].includes(version))||
    !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||'')||
    (branch&&!/^[a-f0-9-]{36}$/.test(branch)))
   return reply({error:'Filtros inválidos'},400);

 if(version==='3'&&(
    [...url.searchParams.keys()].some(k=>
      !['month','branch','version'].includes(k))||
    [...url.searchParams.keys()].some(k=>
      url.searchParams.getAll(k).length!==1)))
   return reply({error:'Filtros inválidos'},400);

 try{
   const base=new URL(process.env.FINANCE_BI_URL);
   if(base.protocol!=='https:'||base.username||
      base.password||base.search||base.hash)throw Error('CONFIG');

   const token=version==='3'
     ? process.env.FINANCE_BI_V3_READ_TOKEN
     : process.env.FINANCE_BI_READ_TOKEN;

   if(version==='3'&&(
      !/^[a-f0-9]{64}$/.test(token||'')||
      token===process.env.FINANCE_BI_READ_TOKEN))
     throw Error('CONFIG');

   base.searchParams.set('month',month);
   if(version==='2'||version==='3')
     base.searchParams.set('version',version);
   if(branch)base.searchParams.set('branch',branch);

   const r=await fetch(base,{
     headers:{Authorization:'Bearer '+token},
     cache:'no-store',redirect:'error',
     signal:AbortSignal.timeout(15000),
   });

   if(!r.ok)throw Error('UPSTREAM');

   const validator=version==='3'
     ?validateCommercialV3
     :version==='2'?validateCommercial:validate;

   return reply(validator(await r.json(),month,branch));
 }catch{
   return reply({
     error:'No fue posible consultar Finance. Reintenta.'
   },502);
 }
}
