import{test}from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import{createSessionToken}from'../lib/auth.js';
test('BI API independently validates current signed session and forwards only a dedicated server credential',async()=>{let src=fs.readFileSync(new URL('../app/api/larousse/route.js',import.meta.url),'utf8');src=src.replace("'../../../lib/auth'",JSON.stringify(new URL('../lib/auth.js',import.meta.url).href)).replace("'../../../lib/larousse.mjs'",JSON.stringify(new URL('../lib/larousse.mjs',import.meta.url).href)).replace("'../../../lib/larousse-commercial.mjs'",JSON.stringify(new URL('../lib/larousse-commercial.mjs',import.meta.url).href));const{GET}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));const saved={...process.env},fetcher=globalThis.fetch;try{process.env.SESSION_SECRET='fictional-test';process.env.FINANCE_BI_READ_TOKEN='dedicated-only';process.env.FINANCE_BI_URL='https://finance.example/api/integrations/bi/v1/commercial-cuts';const req=token=>({url:'https://bi.example/api/larousse?month=2026-11',cookies:{get:()=>token?{value:token}:undefined}});let calls=0;globalThis.fetch=async(url,options)=>{calls++;assert.equal(url.origin,'https://finance.example');assert.equal(options.headers.Authorization,'Bearer dedicated-only');return Response.json({schema:'finance-bi-cuts-v1',month:'2026-11',queried_at:new Date().toISOString(),branches:[],rows:[]})};assert.equal((await GET(req())).status,401);assert.equal((await GET(req('invalid'))).status,401);assert.equal(calls,0);const good=await createSessionToken('fictional-test');const r=await GET(req(good));assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(calls,1);process.env.SESSION_SECRET='changed';assert.equal((await GET(req(good))).status,401);assert.equal(calls,1)}finally{process.env=saved;globalThis.fetch=fetcher}});
test('V2 is explicitly forwarded, authenticated, validated and fails closed on invalid target coverage',async()=>{let source=fs.readFileSync(new URL('../app/api/larousse/route.js',import.meta.url),'utf8');for(const name of['auth','larousse.mjs','larousse-commercial.mjs'])source=source.replace(JSON.stringify('../../../lib/'+name).replaceAll('"',"'"),JSON.stringify(new URL('../lib/'+(name==='auth'?'auth.js':name),import.meta.url).href));const{GET}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));const old={...process.env},fetcher=globalThis.fetch;try{process.env.SESSION_SECRET='fictional-v2';process.env.FINANCE_BI_READ_TOKEN='fictional-credential';process.env.FINANCE_BI_URL='https://finance.example/api/integrations/bi/v1/commercial-cuts';const token=await createSessionToken('fictional-v2'),request={url:'https://bi.example/api/larousse?month=2026-11&version=2',cookies:{get:()=>({value:token})}};let broken=false;globalThis.fetch=async(url,options)=>{assert.equal(url.searchParams.get('version'),'2');assert.equal(options.headers.Authorization,'Bearer fictional-credential');return Response.json({schema:'finance-bi-commercial-v2',month:'2026-11',queried_at:new Date().toISOString(),branches:[{id:'a',name:'A'}],rows:[],targets:broken?[]:[{branch_id:'a',amount:null}]})};const response=await GET(request);assert.equal(response.status,200);assert.equal((await response.json()).targets[0].amount,null);broken=true;assert.equal((await GET(request)).status,502);process.env.SESSION_SECRET='changed';assert.equal((await GET(request)).status,401)}finally{process.env=old;globalThis.fetch=fetcher}});

test("V3 uses its dedicated server credential and preserves explicit unknown",async()=>{
  let source=fs.readFileSync(new URL(
    "../app/api/larousse/route.js",import.meta.url),"utf8");

  for(const name of ["auth","larousse.mjs","larousse-commercial.mjs"])
    source=source.replace(
      "'../../../lib/"+name+"'",
      JSON.stringify(new URL(
        "../lib/"+(name==="auth"?"auth.js":name),import.meta.url
      ).href)
    );

  const {GET}=await import(
    "data:text/javascript;base64,"+Buffer.from(source).toString("base64")
  );

  const old={...process.env},fetcher=globalThis.fetch;

  try{
    process.env.SESSION_SECRET="fixture-v3";
    process.env.FINANCE_BI_READ_TOKEN="a".repeat(64);
    process.env.FINANCE_BI_V3_READ_TOKEN="b".repeat(64);
    process.env.FINANCE_BI_URL=
      "https://finance.example/api/integrations/bi/v1/commercial-cuts";

    const token=await createSessionToken("fixture-v3");
    const id="20000000-0000-4000-8000-000000000001";

    const request={
      url:"https://bi.example/api/larousse?month=2026-12&version=3",
      cookies:{get:()=>({value:token})},
    };

    let calls=0;

    globalThis.fetch=async(url,options)=>{
      calls++;
      assert.equal(url.searchParams.get("version"),"3");
      assert.equal(options.headers.Authorization,"Bearer "+"b".repeat(64));

      return Response.json({
        schema:"finance-bi-commercial-v3",
        month:"2026-12",queried_at:"2026-12-11T06:00:00Z",
        branches:[{id,name:"A",coverage_status:"UNAVAILABLE"}],
        rows:[],targets:[{branch_id:id,amount:"100.00"}],
      });
    };

    const response=await GET(request);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).branches,[
      {id,name:"A",coverage_status:"UNAVAILABLE"},
    ]);

    delete process.env.FINANCE_BI_V3_READ_TOKEN;

    assert.equal((await GET(request)).status,502);
    assert.equal(calls,1);
  }finally{
    process.env=old;
    globalThis.fetch=fetcher;
  }
});

test('income BFF independently authorizes session, restricts scope and validates response',async()=>{
  let source=fs.readFileSync(new URL('../app/api/larousse/income/route.js',import.meta.url),'utf8');
  for(const name of ['auth','larousse-income.mjs'])
    source=source.replace("'../../../../lib/"+name+"'",JSON.stringify(new URL('../lib/'+(name==='auth'?'auth.js':name),import.meta.url).href));
  const {GET}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const old={...process.env},fetcher=globalThis.fetch;
  try{
    process.env.SESSION_SECRET='fixture-income';
    process.env.FINANCE_BI_V3_READ_TOKEN='b'.repeat(64);
    process.env.FINANCE_BI_READ_TOKEN='a'.repeat(64);
    process.env.FINANCE_BI_URL='https://finance.example/api/integrations/bi/v1/commercial-cuts';
    const session=await createSessionToken('fixture-income');
    const req=(query='month=2026-12',token=session)=>({url:'https://bi.example/api/larousse/income?'+query,cookies:{get:()=>({value:token})}});
    let calls=0,broken=false;
    globalThis.fetch=async(url,options)=>{
      calls++;assert.equal(url.href,process.env.FINANCE_BI_URL+'?month=2026-12&version=income');
      assert.equal(options.headers.Authorization,'Bearer '+'b'.repeat(64));
      assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
      return Response.json({schema:'finance-bi-income-v1',month:broken?'2026-11':'2026-12',
        queried_at:'2026-12-23T21:00:00Z',branches:[],rows:[]});
    };
    assert.equal((await GET(req('month=2026-12','invalid'))).status,401);
    for(const q of ['month=2026-13','month=2026-12&branch=anything','month=2026-12&month=2026-11','month=2026-12&version=3'])
      assert.equal((await GET(req(q))).status,400);
    assert.equal(calls,0);
    const r=await GET(req());assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
    broken=true;assert.equal((await GET(req())).status,502);
    process.env.FINANCE_BI_V3_READ_TOKEN=process.env.FINANCE_BI_READ_TOKEN;
    assert.equal((await GET(req())).status,502);assert.equal(calls,2);
  }finally{process.env=old;globalThis.fetch=fetcher}
});
