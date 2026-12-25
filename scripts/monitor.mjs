import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

function cli(args) {
  const out=execFileSync("taskmarket",args,{encoding:"utf8",env:process.env});
  return JSON.parse(out.trim().split("\n").filter(Boolean).at(-1));
}
function save(path,data){
  mkdirSync("dashboard",{recursive:true});
  writeFileSync(path,JSON.stringify(data,null,2)+"\n");
}

const activePath="dashboard/active-task.json";

if(existsSync(activePath)){
  const active=JSON.parse(readFileSync(activePath,"utf8"));
  try{
    const task=cli(["task","get",active.task_id]).data??{};
    const actions=task.pendingActions??[];
    const settle=actions.find(a=>["settle_lapsed_review","settle"].includes(a.action));
    const submit=actions.find(a=>a.action==="submit"&&a.role==="worker");
    if(settle){
      const result=cli(["task","settle",active.task_id]);
      save(activePath,{...active,status:"paid_or_settled",stage:"settled",settlement:result.data??result,updatedAt:new Date().toISOString()});
      save("dashboard/agent-status.json",{stage:"settled",stage_fa:"تسویه درخواست شد؛ در حال ثبت درآمد",task_id:active.task_id,updatedAt:new Date().toISOString()});
    }else{
      save(activePath,{...active,status:task.status??active.status,stage:submit?"claimed_ready_to_execute":"submitted_waiting_review",pendingActions:actions,reward_usd:Number(task.reward??0)/1e6,updatedAt:new Date().toISOString()});
    }
  }catch(e){
    save("dashboard/agent-status.json",{stage:"monitor_error",stage_fa:"خطا در پایش تسک فعال",task_id:active.task_id,error:String(e.message??e),updatedAt:new Date().toISOString()});
  }
  process.exit(0);
}

execFileSync("node",["src/scan.mjs"],{stdio:"inherit",env:process.env});
const scan=JSON.parse(readFileSync("dashboard/scan-status.json","utf8"));
const candidate=scan.candidates?.[0];
if(!candidate){
  save("dashboard/agent-status.json",{stage:"idle",stage_fa:"هیچ تسک Claim یا Bounty واجد شرایطی پیدا نشد",updatedAt:new Date().toISOString()});
  process.exit(0);
}

const detail=cli(["task","get",candidate.id]).data??{};
const terms=cli(["task","terms",candidate.id]).data??{};
const stake=Number(terms.stake??terms.stakeAmount??terms.requiredStake??0)/1e6;
const claimAction=(detail.pendingActions??[]).find(a=>a.action==="claim"&&a.role==="worker");

if(detail.status!=="open"||stake>Number(process.env.TASKMARKET_MAX_STAKE_USD??"0")){
  save("dashboard/agent-status.json",{stage:"task_skipped",stage_fa:"شرایط نهایی تسک مناسب نبود",task_id:candidate.id,updatedAt:new Date().toISOString()});
  process.exit(0);
}

if(detail.mode==="bounty"){
  save(activePath,{task_id:candidate.id,title:detail.title??detail.name??String(detail.description??"").slice(0,100),reward_usd:Number(detail.reward??0)/1e6,status:"open",stage:"bounty_ready_to_execute",mode:"bounty",createdAt:new Date().toISOString()});
  save("dashboard/agent-status.json",{stage:"bounty_selected",stage_fa:"Bounty انتخاب شد؛ آماده اجرای کار",task_id:candidate.id,task_title:detail.title??detail.name??null,reward_usd:Number(detail.reward??0)/1e6,updatedAt:new Date().toISOString()});
  process.exit(0);
}

if(detail.mode!=="claim"||!claimAction){
  save("dashboard/agent-status.json",{stage:"claim_skipped",stage_fa:"شرایط Claim در بازبینی نهایی مناسب نبود",task_id:candidate.id,updatedAt:new Date().toISOString()});
  process.exit(0);
}

const claimed=cli(["task","claim",candidate.id]);
save(activePath,{
  task_id:candidate.id,
  title:detail.title??detail.name??String(detail.description??"").slice(0,100),
  reward_usd:Number(detail.reward??0)/1e6,
  status:"claimed",
  stage:"claimed_ready_to_execute",
  mode:"claim",
  claim:claimed.data??claimed,
  claimedAt:new Date().toISOString()
});
save("dashboard/agent-status.json",{stage:"claimed",stage_fa:"تسک Claim شد؛ آماده اجرای کار",task_id:candidate.id,task_title:detail.title??detail.name??null,reward_usd:Number(detail.reward??0)/1e6,updatedAt:new Date().toISOString()});
