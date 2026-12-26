// Small, deterministic projection of the recorded tables for the offline UI.
// Only task text, options, normalized ballots, and token counts travel to the app.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { summarize } from "./check.mjs";
const read = name => readFileSync(new URL(name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const tasks=JSON.parse(read("tasks.json"));
const tasksHash=createHash("sha256").update(read("tasks.json")).digest("hex");
const packs = [
  ["qwen","Qwen2.5-Coder 7B","Локально · Q4_K_M"],
  ["yandex","DeepSeek V4.1 Flash","Яндекс Cloud"],
];
const names=["Отмена потока","Индекс проекта","Возврат к чату","Папка для плана","Окно контекста","Просмотр правок","Справка без сети","Перенос настроек","Лимит запросов","Переименование","Очередь задач","Контрастная тема","Происхождение ошибки","План в терминале","Смена модели","Учёт расходов"];
assert.equal(tasks.length,names.length);
const models=packs.map(([id,name,provider])=>{
 const {rows,paths,summary,tasksHash:hash}=JSON.parse(read(id+".json"));
 assert.equal(hash,tasksHash);
 assert.deepEqual(summarize(rows,paths),summary);
 assert.equal(rows.length,114);
 const cases=tasks.map((task,i)=>{
   const path=paths[i].full;
   const votes=rows.filter(r=>r.id===task.id);
   assert.equal(paths[i].id,task.id);
   assert.equal(summary.detail[i].exhaustive.winner,path.winner);
   assert.equal(task.plan.options.length*(task.plan.options.length-1),votes.length);
   return {used:path.path.length, winner:path.winner,
     votes:votes.map(({left,right,verdict,input,output})=>({left,right,verdict,tokens:input+output}))};
 });
 return {id,name,provider,cases};
});
const projected={tasksHash,tasks:tasks.map(({id,task,context,plan},i)=>({id,name:names[i],task,context,options:plan.options})),models};
const dest=new URL("../../../../plugins/continue-main/gui/src/components/architecture/study.record.json",import.meta.url);
const content=JSON.stringify(projected)+"\n";
if(process.argv.includes("--check"))assert.equal(readFileSync(dest,"utf8").replaceAll("\r\n","\n"),content);
else writeFileSync(dest,content);
console.log("Verified",models.length,"recordings of",tasks.length,"scenarios");
