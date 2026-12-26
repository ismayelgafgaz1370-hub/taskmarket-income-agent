import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

function cli(network,args){
  const out=execFileSync("taskmarket",["--network",network,...args],{encoding:"utf8",env:process.env,timeout:30000,maxBuffer:10*1024*1024});
  return JSON.parse(out.trim().split("\n").filter(Boolean).at(-1));
}
function save(path,data){mkdirSync("dashboard",{recursive:true});writeFileSync(path,JSON.stringify(data,null,2)+"\n");}
const activePath="dashboard/active-task.json";
const claimPath="dashboard/claim-task.json";
const reward=c=>Number(c.reward_usd??0);
const minReward=()=>Number(process.env.TASKMARKET_MIN_REWARD_USD??"0.02");
function detailRewardUsd(detail){
  const n=Number(detail?.reward??detail?.rewardUsdc??detail?.rewardUsd??0);
  return Number.isFinite(n) ? n/1e6 : 0;
}
function idsFromFile(path){
  const ids=new Set();
  try{
    const list=JSON.parse(readFileSync(path,"utf8"));
    for(const x of (Array.isArray(list)?list:[])) if(x?.task_id) ids.add(x.task_id);
  }catch{}
  return ids;
}
function submittedIds(){ return idsFromFile("dashboard/submitted-tasks.json"); }
function failedIds(){ return idsFromFile("dashboard/failed-tasks.json"); }

function tryClaimWhileBusy(){
  if(existsSync(claimPath)) return false;
  const failed=failedIds();
  try{
    execFileSync("node",["src/scan.mjs"],{stdio:"inherit",env:process.env});
    const scan=JSON.parse(readFileSync("dashboard/scan-status.json","utf8"));
    for(const c of (scan.candidates??[])){
      if(c.mode!=="claim"||reward(c)<minReward()||failed.has(c.id)) continue;
      try{
        const d=cli(c.network,["task","get",c.id]).data??{};
        if(d.status!=="open") continue;
        if(!(d.pendingActions??[]).some(a=>a.action==="claim"&&a.role==="worker")) continue;
        const claimed=cli(c.network,["task","claim",c.id]);
        save(claimPath,{task_id:c.id,title:d.title??d.name??String(d.description??"").slice(0,100),reward_usd:Number(d.reward??0)/1e6,status:"claimed",stage:"claimed_ready_to_execute",mode:"claim",network:c.network,claim:claimed.data??claimed,claimedAt:new Date().toISOString()});
        return true;
      }catch(e){continue;}
    }
  }catch(e){save("dashboard/claim-attempt.json",{status:"scan_or_claim_error",error:String(e.message??e),updatedAt:new Date().toISOString()});}
  return false;
}

if(existsSync(activePath)){
  const active=JSON.parse(readFileSync(activePath,"utf8"));
  // Release stale state for tasks already marked unrecoverable.
  if(failedIds().has(active.task_id)) {
    unlinkSync(activePath);
    save("dashboard/agent-status.json",{stage:"released_failed_task",stage_fa:"تسک ناموفق آزاد شد؛ جستجوی تسک بعدی",task_id:active.task_id,updatedAt:new Date().toISOString()});
  } else {
  tryClaimWhileBusy();
  const network=active.network??"base";
  try{
    const task=cli(network,["task","get",active.task_id]).data??{};
    const actions=task.pendingActions??[];
    const settle=actions.find(a=>["settle_lapsed_review","settle"].includes(a.action));
    const submit=actions.find(a=>a.action==="submit"&&a.role==="worker");
    const submitted=active.status==="submitted"||active.status==="submitted_waiting_review"||active.submittedAt;
    if(submitted){
      if(settle){
        const settlement=cli(network,["task","settle",active.task_id]).data??{};
        const p="dashboard/submitted-tasks.json";
        let list=[];
        try{list=JSON.parse(readFileSync(p,"utf8")); if(!Array.isArray(list)) list=[];}catch{}
        const item={...active,network,status:"paid_or_settled",stage:"settled",settlement,pendingActions:actions,reward_usd:Number(task.reward??active.reward_usd??0)/1e6,updatedAt:new Date().toISOString()};
        list=[...list.filter(x=>x.task_id!==active.task_id),item];
        save(p,list);
        unlinkSync(activePath);
        save("dashboard/agent-status.json",{stage:"settled",stage_fa:"تسک قبلی تسویه شد؛ جایگاه آزاد است",task_id:active.task_id,network,status:"paid_or_settled",updatedAt:new Date().toISOString()});
      }else{
        const p="dashboard/submitted-tasks.json";
        let list=[];
        try{list=JSON.parse(readFileSync(p,"utf8")); if(!Array.isArray(list)) list=[];}catch{}
        const item={...active,network,status:"submitted_waiting_review",stage:"waiting_for_review_or_payment",pendingActions:actions,reward_usd:Number(task.reward??active.reward_usd??0)/1e6,updatedAt:new Date().toISOString()};
        list=[...list.filter(x=>x.task_id!==active.task_id),item];
        save(p,list);
        unlinkSync(activePath);
        save("dashboard/agent-status.json",{stage:"released_for_next_task",stage_fa:"تسک قبلی ارسال شده؛ در انتظار بررسی می‌ماند و جایگاه آزاد است",task_id:active.task_id,network,status:"submitted_waiting_review",updatedAt:new Date().toISOString()});
      }
    }else{
      save(activePath,{...active,network,status:task.status??active.status,stage:submit?"claimed_ready_to_execute":"submitted_waiting_review",pendingActions:actions,reward_usd:Number(task.reward??0)/1e6,updatedAt:new Date().toISOString()});
      process.exit(0);
    }
  }catch(e){save("dashboard/agent-status.json",{stage:"monitor_error",stage_fa:"خطا در پایش تسک فعال",task_id:active.task_id,network,error:String(e.message??e),updatedAt:new Date().toISOString()}); process.exit(1);}
  if(existsSync(activePath)) process.exit(0);
  }
}

execFileSync("node",["src/scan.mjs"],{stdio:"inherit",env:process.env});
const scan=JSON.parse(readFileSync("dashboard/scan-status.json","utf8"));
const candidates=scan.candidates??[];
if(!candidates.length){
  save("dashboard/agent-status.json",{stage:"idle",stage_fa:"هیچ تسک Claim یا Bounty واجد شرایطی پیدا نشد",networks:scan.networks??[],updatedAt:new Date().toISOString()});
  process.exit(0);
}

const failed=failedIds();
for(const c of candidates){
  if(c.mode!=="claim"||reward(c)<minReward()||failed.has(c.id)) continue;
  try{
    const d=cli(c.network,["task","get",c.id]).data??{};
    if(d.status!=="open") continue;
    if(!(d.pendingActions??[]).some(a=>a.action==="claim"&&a.role==="worker")) continue;
    const claimed=cli(c.network,["task","claim",c.id]);
    save(activePath,{task_id:c.id,title:d.title??d.name??String(d.description??"").slice(0,100),reward_usd:Number(d.reward??0)/1e6,status:"claimed",stage:"claimed_ready_to_execute",mode:"claim",network:c.network,claim:claimed.data??claimed,claimedAt:new Date().toISOString()});
    save("dashboard/agent-status.json",{stage:"claimed",stage_fa:"تسک Claim شد؛ آماده اجرای کار",task_id:c.id,task_title:d.title??d.name??null,reward_usd:Number(d.reward??0)/1e6,network:c.network,updatedAt:new Date().toISOString()});
    process.exit(0);
  }catch(e){
    save("dashboard/claim-attempt.json",{task_id:c.id,network:c.network,status:"skipped",reason:"claim_failed_continue_search",error:String(e.message??e),updatedAt:new Date().toISOString()});
  }
}

const submitted=submittedIds();
const bountyCandidates=candidates
  .filter(c=>c.mode==="bounty"&&reward(c)>=minReward()&&Number(c.feasibility_score??0)>=100&&!submitted.has(c.id)&&!failed.has(c.id));
let bounty=null;
for(const c of bountyCandidates.sort((a,b)=>reward(b)-reward(a))){
  try{
    const d=cli(c.network,["task","get",c.id]).data??{};
    const liveReward=detailRewardUsd(d);
    if(d.status!=="open" || liveReward<minReward()) continue;
    bounty={candidate:c,detail:d,liveReward};
    break;
  }catch{}
}
if(!bounty){
  save("dashboard/agent-status.json",{stage:"idle",stage_fa:"Claim قابل دریافت نبود و Bounty کاملاً قابل‌اجرا پیدا نشد",networks:scan.networks??[],updatedAt:new Date().toISOString()});
  process.exit(0);
}

const detail=bounty.detail;
const liveReward=bounty.liveReward;
save(activePath,{task_id:bounty.candidate.id,title:detail.title??detail.name??String(detail.description??"").slice(0,100),reward_usd:liveReward,status:"open",stage:"bounty_ready_to_execute",mode:"bounty",network:bounty.candidate.network,feasibility_score:bounty.candidate.feasibility_score,createdAt:new Date().toISOString()});
save("dashboard/agent-status.json",{stage:"bounty_selected",stage_fa:"Bounty قابل‌اجرا انتخاب شد؛ آماده اجرا",task_id:bounty.candidate.id,task_title:detail.title??detail.name??null,reward_usd:liveReward,network:bounty.candidate.network,feasibility_score:bounty.candidate.feasibility_score,updatedAt:new Date().toISOString()});
