const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
function load(file, mocks={}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code,{exports,require:name=>mocks[name]||require(name),Buffer,File,Blob,FormData,Response,Request,AbortSignal,process,console});
  return exports;
}
const inventory=load('src/lib/inventory.ts');
const {parseManualLines}=load('src/lib/manual-order.ts',{'./inventory':inventory});
const id='11111111-1111-4111-8111-111111111111';
const good={itemId:id,quantity:'2',unitCost:'12.50'};
assert.equal(parseManualLines([good])[0].quantity,2);
assert.equal(parseManualLines([good])[0].unitCost,12.5);
for(const lines of [[],[good,good],[{...good,quantity:0}],[{...good,quantity:-1}],[{...good,quantity:'oops'}],[{...good,unitCost:-1}],[{...good,unitCost:''}],[{...good,itemId:'bad'}],Array(201).fill(good)]) assert.throws(()=>parseManualLines(lines));
let session=true, permission=true, exists=true, writes=[];
const mocks={
 'next/server':{NextResponse:{json:(data,options)=>Response.json(data,options)}},
 '@/lib/auth':{auth:{api:{getSession:async()=>session?{user:{id:'u'}}:null}}},
 '@/lib/tenant':{getTenantContext:async()=>({companyId:'company',userId:'u'}),getAuthorizationMap:async()=>({'inventory.manage':{companyWide:permission}})},
 '@/lib/postgres':{pool:{query:async(sql,args)=>{assert.equal(args[0],'company');return{rows:exists?[{id}]:[]}},connect:async()=>({query:async(sql,args)=>{writes.push(sql);return{rowCount:1}},release(){}})}},
 '@/lib/security':{consumeRateLimit:async()=>({allowed:true}),requestSecurityContext:()=>({requestId:'r',ipHash:'hash'})},
 '@/lib/inventory':inventory
};
const {POST}=load('src/app/api/inventory/upload/route.ts',mocks);
function req(bytes){const form=new FormData();form.append('itemId',id);form.append('file',new Blob([bytes]),'image.png');return new Request('http://localhost/api/inventory/upload',{method:'POST',body:form});}
(async()=>{
 session=false;assert.equal((await POST(req('bad'))).status,401);
 session=true;permission=false;assert.equal((await POST(req('bad'))).status,403);
 permission=true;assert.equal((await POST(req('<svg/>'))).status,400);
 exists=false;assert.equal((await POST(req(Buffer.from([137,80,78,71,13,10,26,10])))).status,404);
 assert.equal(writes.length,0);
 console.log('PASS: manual-order validation and upload authentication, permission, format and tenant-item checks (15 assertions).');
})().catch(e=>{console.error(e);process.exitCode=1});
