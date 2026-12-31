'use strict';
// Run as a regular user under X11 or Xvfb on Debian 13. The bundled Linux
// xrun exports the final Robot field. Windows rc11 lacks that export flag.
// Use a writable checkout for the temporary Cyrillic test directory.
const path=require('node:path');
const {join,resolve,dirname}=path;
const fs=require('node:fs');
const assert=require('node:assert/strict');
const child=require('node:child_process');
const {environment}=require('../extension/runtime');
const launches=[];
const launch=child.execFile;
child.execFile=(path,args,options,cb)=>{
  launches.push({path,args,DISPLAY:options.env.DISPLAY});
  return launch(path,args,options,cb);
};
const api=require('../extension/kumir-native');
const {parseField,serializeField,normalizeField}=require('../extension/kumir_field');
const root=resolve(process.argv[2] || '/opt/xynapse-light/resources/app'), practice=join(__dirname,'../practice');
const dir=fs.mkdtempSync(join(__dirname,'Класс 7А & '));
console.log('root',root,process.getuid(),process.env.DISPLAY,process.version);
assert.ok(process.env.DISPLAY);
assert.notEqual(process.getuid(),0);
const env=environment();
const painted=f=>f.cells.filter(c=>c.painted).map(c=>100*c.y+c.x).sort((a,b)=>a-b);
const count=[[5,2,7],[6,1,7],[3,5,0]];
function call(tool,args,inp=''){
 const res=child.spawnSync(api.executable(root,tool),args,{env,cwd:dir,input:inp,timeout:9000,encoding:'utf8'});
 assert.equal(res.error,undefined);
 assert.equal(res.status,0,JSON.stringify(res));
 assert.equal(res.stderr,'');
 return res.stdout;
}
function robot(job,n,field,which,k,from){
 const to=join(dir,'Итог-'+which+'.fil');
 if(!from){from=join(dir,'Старт-'+which+'.fil');fs.writeFileSync(from,serializeField(field));}
 const prev=fs.readFileSync(from);
 const expected=field.cells.filter(c=>n===2 || (c.walls&8 && (n===1||!(c.walls&4)))).map(c=>c.y*100+c.x).sort((a,b)=>a-b);
 assert.equal(expected.length,k);
 assert.equal(call('xrun',['--pipe','--field='+from,'--robotdump='+to,job.output]),'');
 assert.deepEqual(fs.readFileSync(from),prev);
 const after=parseField(fs.readFileSync(to));
 assert.deepEqual(painted(after),expected);
 fs.writeFileSync(join(dir,'input.json'),JSON.stringify({actor:'robot',field}));
 child.execFileSync('/usr/bin/python3',['-I','-B','-X','utf8','-u',join(__dirname,'../extension/kumir_runner.py'),join(practice,'answers','0'+n+'.kum'),'--actors',dir],{cwd:dir,timeout:8000,env});
 const result=JSON.parse(fs.readFileSync(join(dir,'result.json')));
 assert.ok(!result.error);
 assert.deepEqual(after,normalizeField(result.field));
 console.log(which,'painted',k,'robot',after.x,after.y,'OK');
}
async function use(src,onok){
 const job=await api.compile(root,src);
 const run=launches.at(-1);
 assert.equal(run.DISPLAY,process.env.DISPLAY);
 assert.ok(run.args.includes('--pipe'));
 const hasBOM=!!api.encoding(fs.readFileSync(src));
 assert.equal(run.args.includes('-e=UTF-8'),!hasBOM);
 try{await onok(job);}finally{if(job.dispose) await job.dispose();}
 assert.ok(!fs.existsSync(dirname(run.args.find(a=>a.startsWith('-o=')).slice(3))));
}
(async()=>{
 for(const category of ['answers','robot','turtle']){
  for (const file of fs.readdirSync(join(practice,category)).filter(f=>f.endsWith('.kum'))){
   const name=join(practice,category,file);
   await use(name,job=>{
    assert.deepEqual(job.issues,[]);
    if(category!=='answers')return;
    const n=Number(file.slice(0,2));
    for(const [i,s] of ['A','B','C'].entries()){
     const key='0'+n+'-'+s;
     const from=join(practice,'robot',key+'.fil');
     robot(job,n,parseField(fs.readFileSync(from)),key,count[n-1][i],from);
    }
    for(const len of [1,2,7,31,94]){
     const cells=Array.from({length:len},(_,i)=>n===2 ? {x:2,y:96-i,walls:i===len-1?10:2}:{x:2+i,y:96,walls:8});
     if(n===1)cells.push({x:3+len,y:96,walls:8});
     if(n===2)cells.push({x:1,y:97-len,walls:8});
     const field=normalizeField({width:100,height:100,x:2,y:96,cells});
     robot(job,n,field,n+'x'+len,cells.length);
    }
   });
  }
 }
 console.log('Original compiler (UTF-8 BOM, no -e):',launches.length);
 for(const [index,encode] of [s=>Buffer.from(s),s=>Buffer.from('\uFEFF'+s),s=>Buffer.from('\uFEFF'+s,'utf16le'),s=>Buffer.from('\uFEFF'+s,'utf16le').swap16(),s=>Buffer.from(s,'utf16le')].entries()){
  const f=join(dir,'Программа & тест '+index+(index===1?'.KUM':'.kum'));
  fs.writeFileSync(f,encode('алг\nнач\nцел а\nввод а\nвывод "Ответ ", а * 2, нс\nкон\n'));
  await use(f,job=>{assert.deepEqual(job.issues,[]);assert.equal(call('run',['--pipe',job.output],'21\n'),'Ответ 42\n')});
  fs.writeFileSync(f,encode('алг\nнач\nвывод неизвестная\nкон\n'));
  await use(f,job=>{assert.deepEqual(job.issues,[{line:3,start:7,end:17,message:'Имя не объявлено'}]);console.log('codec',index,'OK',job.issues[0])});
 }
 console.log('SUCCESS',launches.length,'native compiler invocations, 24 fields and full Light state comparisons.');
 for(const category of ['answers','robot','turtle']){
  for(const basename of fs.readdirSync(join(practice,category)).filter(f=>f.endsWith('.kum'))){
   const src=fs.readFileSync(join(practice,category,basename),'utf8');
   assert.equal(api.route(src),'field');
   assert.equal(await api.canPreview(root,src),true,basename);
  }
 }
 const extras=[
  ['использовать Робот\nалг\nнач\nдействие\nкон\nалг действие\nнач\nзакрасить\nкон\n','field',true],
  ['использовать Робот\nалг\nнач\nцелтаб А[1:2,1:3]\nзакрасить\nкон\n','field',false],
  ['использовать Робот\nалг\nнач\nвывод (\nкон\n','field',false],
  ['использовать Чертежник\nалг\nнач\nопустить перо\nсместиться на вектор(5,3)\nкон\n','field',true],
  ['использовать Робот\nиспользовать Черепаха\nалг\nнач\nкон\n','desktop',false],
  ['использовать Файлы\nалг\nнач\nкон\n','desktop',false],
  ['алг\nнач\nвывод "Hello", нс\nкон\n','console',true],
  ['использовать Робот\nалг\nнач\nнц пока да\nзакрасить\nкц\nкон\n','field',true],
  ['использовать Робот\nалг\nнач\nкон\n|'+'*'.repeat(524288),'field',false]
 ];
 for(const [src,route,ok] of extras){
  assert.equal(api.route(src),route);
  assert.equal(await api.canPreview(root,src),ok,src.slice(0,80));
 }
 const long=extras[1][0], f=join(dir,'Вспомогательный алгоритм.kum');
 fs.writeFileSync(f,long);
 await use(f,job=>assert.deepEqual(job.issues,[]));
 console.log('SUCCESS route and canPreview 18/18, including valid native program with a 2D array and a loop that must not be executed.');
 const invalid=join(dir,'Ошибка ввода.kum');
 fs.writeFileSync(invalid,'алг\nнач\nвывод неизвестная\nкон\n');
 const doc={isClosed:false,isDirty:false,version:1,lineCount:4,lineAt:n=>({range:{line:n}}),uri:{scheme:'file',fsPath:invalid}};
 let shown,ready,marked;
 const editor={document:doc,revealRange(range){marked=range.line}};
 const vscode={window:{activeTextEditor:editor,visibleTextEditors:[editor],setStatusBarMessage(txt){shown=txt}},workspace:{isTrusted:true},env:{appRoot:root},TextEditorRevealType:{InCenterIfOutsideViewport:1}};
 await api.check(vscode,doc,(_,issues)=>{ready=issues});
 assert.equal(ready[0].line,3);
 assert.equal(marked,2);
 assert.match(shown,/Строка 3 .*Имя не объявлено/);
 console.log('Russian diagnostics',shown);
 const lines=['использовать Чертёжник','алг','нач','опустить перо','кон'];
 fs.writeFileSync(invalid,lines.join('\n')+'\n');
 doc.lineAt=n=>({range:{line:n},text:lines[n]});
 doc.lineCount=lines.length;
 await api.check(vscode,doc,(_,issues)=>ready=issues);
 console.log('Spelling',JSON.stringify(ready));
 assert.match(ready[0].message,/Чертежник.*«е»/);
 await assert.rejects(()=>api.check(vscode,doc,()=>{},false,()=>false),/изменилась/);
 console.log('Verified spelling hint and stale editor guard.');

})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
 assert.equal(dirname(dir),__dirname);
 assert.match(path.basename(dir),/^Класс 7А & [a-zA-Z0-9]{6}$/);
 fs.rmSync(dir,{recursive:true,force:true});
});
