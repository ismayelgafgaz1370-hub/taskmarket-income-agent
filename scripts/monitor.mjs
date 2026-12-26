import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

function cli(network,args){
  const out=execFileSync("taskmarket",["--network",network,...args],{
    encoding:"utf8",env:process.env,timeout:30000,maxBuffer:10*1024*1024
  });
  return JSON.parse(out.trim().split("\n").filter(Boolean).at(-1));
}
function save(path,data){
  mkdirSync("dashboard",{recursive:true});
  writeFileSync(path,JSON.stringify(data,null,2)+"\n");
}

const activePath="dashboard/active-task.json";
const claimPath="dashboard/claim-task.json";

function tryClaimWhileBusy(){
  if(existsSync(claimPath)) return false;
  try{
    execFileSync("node",["src/scan.mjs"],{stdio:"inherit",env:process.env});
    const scan=JSON.parse(readFileSync("dashboard/scan-status.json","utf8"));
    for(const c of (scan.candidates??[])){
      if(c.mode!=="claim") continue;
      const d=cli(c.network,["task","get",c.id]).data??{};
      if(d.status!=="open") continue;
      const tm=cli(c.network,["task","terms",c.id]).data??{};
      const st=Number(tm.stake??tm.stakeAmount??tm.requiredStake??0)/1e6;
      if(st>Number(process.env.TASKMARKET_MAX_STAKE_USD??"0")) continue;
      const ca=(d.pendingActions??[]).find(a=>a.action==="claim"&&a.role==="worker");
      if(!ca) continue;
      try{
        const claimed=cli(c.network,["task","claim",c.id]);
        save(claimPath,{
          task_id:c.id,
          title:d.title??d.name??String(d.description??"").slice(0,100),
          reward_usd:Number(d.reward??0)/1e6,
          status:"claimed",
          stage:"claimed_ready_to_execute",
          mode:"claim",
          network:c.network,
          claim:claimed.data??claimed,
          claimedAt:new Date().toISOString()
        });
        save("dashboard/agent-status.json",{
          stage:"claimed_parallel",
          stage_fa:"Claim هم‌زمان با Bounty گرفته شد",
          task_id:c.id,
          task_title:d.title??d.name??null,
          reward_usd:Number(d.reward??0)/1e6,
          network:c.network,
          updatedAt:new Date().toISOString()
        });
        return true;
      }catch(e){
        const msg=String(e.message??e);
        // A TAP-gated Claim must never block the worker from trying other
        // non-TAP Claims/Bounties on the same scan cycle.
        if (/tap|verified|eligib|not.?eligible/i.test(msg)) continue;
        save("dashboard/claim-attempt.json",{task_id:c.id,network:c.network,status:"claim_failed",error:String(e.message??e),updatedAt:new Date().toISOString()});
      }
    }
  }catch(e){
    save("dashboard/claim-attempt.json",{status:"scan_or_claim_error",error:String(e.message??e),updatedAt:new Date().toISOString()});
  }
  return false;
}

if(existsSync(activePath)){
  const active=JSON.parse(readFileSync(activePath,"utf8"));
  tryClaimWhileBusy();
  const network=active.network??"base";
  try{
    const task=cli(network,["task","get",active.task_id]).data??{};
    const actions=task.pendingActions??[];
    const settle=actions.find(a=>["settle_lapsed_review","settle"].includes(a.action));
    const submit=actions.find(a=>a.action==="submit"&&a.role==="worker");
    if(settle){
      const result=cli(network,["task","settle",active.task_id]);
      save(activePath,{...active,network,status:"paid_or_settled",stage:"settled",settlement:result.data??result,updatedAt:new Date().toISOString()});
      save("dashboard/agent-status.json",{stage:"settled",stage_fa:"تسویه درخواست شد؛ در حال ثبت درآمد",task_id:active.task_id,network,updatedAt:new Date().toISOString()});
    }else{
      save(activePath,{...active,network,status:task.status??active.status,stage:submit?"claimed_ready_to_execute":"submitted_waiting_review",pendingActions:actions,reward_usd:Number(task.reward??0)/1e6,updatedAt:new Date().toISOString()});
    }
  }catch(e){
    save("dashboard/agent-status.json",{stage:"monitor_error",stage_fa:"خطا در پایش تسک فعال",task_id:active.task_id,network,error:String(e.message??e),updatedAt:new Date().toISOString()});
  }
  process.exit(0);
}

execFileSync("node",["src/scan.mjs"],{stdio:"inherit",env:process.env});
const scan=JSON.parse(readFileSync("dashboard/scan-status.json","utf8"));
const candidates=scan.candidates??[];
if(!candidates.length){
  save("dashboard/agent-status.json",{stage:"idle",stage_fa:"هیچ تسک Claim یا Bounty واجد شرایطی پیدا نشد",networks:scan.networks??[],updatedAt:new Date().toISOString()});
  process.exit(0);
}

// Claim has priority across all supported production networks.
let selected=null;
let selectedDetail=null;
let selectedMode=null;

for(const c of candidates){
  if(c.mode!=="claim") continue;
  try {
    const d=cli(c.network,["task","get",c.id]).data??{};
    if(d.status!=="open") continue;
    const tm=cli(c.network,["task","terms",c.id]).data??{};
    const st=Number(tm.stake??tm.stakeAmount??tm.requiredStake??0)/1e6;
    if(st>Number(process.env.TASKMARKET_MAX_STAKE_USD??"0")) continue;
    const ca=(d.pendingActions??[]).find(a=>a.action==="claim"&&a.role==="worker");
    if(ca){
      selected=c; selectedDetail=d; selectedMode="claim";
      break;
    }
  } catch(e) {
    save("dashboard/claim-attempt.json",{task_id:c.id,network:c.network,status:"skipped",reason:"candidate_read_failed_continue_search",error:String(e.message??e),updatedAt:new Date().toISOString()});
    continue;
  }
}

if(!selected){
  for(const c of candidates){
    if(c.mode!=="bounty") continue;
    try {
      const d=cli(c.network,["task","get",c.id]).data??{};
      if(d.status!=="open") continue;
      const tm=cli(c.network,["task","terms",c.id]).data??{};
      const st=Number(tm.stake??tm.stakeAmount??tm.requiredStake??0)/1e6;
      if(st>Number(process.env.TASKMARKET_MAX_STAKE_USD??"0")) continue;
      selected=c; selectedDetail=d; selectedMode="bounty";
      break;
    } catch(e) {
      save("dashboard/claim-attempt.json",{task_id:c.id,network:c.network,status:"skipped",reason:"candidate_read_failed_continue_search",error:String(e.message??e),updatedAt:new Date().toISOString()});
      continue;
    }
  }
}

if(!selected){
  save("dashboard/agent-status.json",{stage:"idle",stage_fa:"Claim مناسبی نبود و Bounty واجد شرایطی هم پیدا نشد",updatedAt:new Date().toISOString()});
  process.exit(0);
}

const detail=selectedDetail;
const candidate=selected;

if(selectedMode==="bounty"){
  save(activePath,{task_id:candidate.id,title:detail.title??detail.name??String(detail.description??"").slice(0,100),reward_usd:Number(detail.reward??0)/1e6,status:"open",stage:"bounty_ready_to_execute",mode:"bounty",network:candidate.network,createdAt:new Date().toISOString()});
  save("dashboard/agent-status.json",{stage:"bounty_selected",stage_fa:"Claim مناسب پیدا نشد؛ Bounty انتخاب شد",task_id:candidate.id,task_title:detail.title??detail.name??null,reward_usd:Number(detail.reward??0)/1e6,network:candidate.network,updatedAt:new Date().toISOString()});
  process.exit(0);
}

// Try Claim candidates one-by-one. If a Claim cannot be taken, skip it
// immediately and continue searching instead of failing the whole cycle.
let claimedResult=null;
let claimedCandidate=null;
let claimedDetail=null;

for(const c of candidates){
  if(c.mode!=="claim") continue;
  try{
    const d=cli(c.network,["task","get",c.id]).data??{};
    if(d.status!=="open") continue;
    const tm=cli(c.network,["task","terms",c.id]).data??{};
    const st=Number(tm.stake??tm.stakeAmount??tm.requiredStake??0)/1e6;
    if(st>Number(process.env.TASKMARKET_MAX_STAKE_USD??"0")) continue;
    const ca=(d.pendingActions??[]).find(a=>a.action==="claim"&&a.role==="worker");
    if(!ca) continue;

    const claimed=cli(c.network,["task","claim",c.id]);
    claimedResult=claimed;
    claimedCandidate=c;
    claimedDetail=d;
    break;
  }catch(e){
    // Claim unavailable/expired/already taken/TAP-ineligible: reject this
    // candidate locally and keep scanning the next Claim.
    save("dashboard/claim-attempt.json",{
      task_id:c.id,
      network:c.network,
      status:"skipped",
      reason:"claim_failed_continue_search",
      error:String(e.message??e),
      updatedAt:new Date().toISOString()
    });
    continue;
  }
}

if(!claimedCandidate){
  // No Claim could actually be acquired. Continue with the Bounty fallback.
  for(const c of candidates){
    if(c.mode!=="bounty") continue;
    try{
      const d=cli(c.network,["task","get",c.id]).data??{};
      if(d.status!=="open") continue;
      const tm=cli(c.network,["task","terms",c.id]).data??{};
      const st=Number(tm.stake??tm.stakeAmount??tm.requiredStake??0)/1e6;
      if(st>Number(process.env.TASKMARKET_MAX_STAKE_USD??"0")) continue;
      selected=c; selectedDetail=d; selectedMode="bounty";
      break;
    }catch(e){
      continue;
    }
  }
}

if(claimedCandidate){
  save(activePath,{
    task_id:claimedCandidate.id,
    title:claimedDetail.title??claimedDetail.name??String(claimedDetail.description??"").slice(0,100),
    reward_usd:Number(claimedDetail.reward??0)/1e6,
    status:"claimed",
    stage:"claimed_ready_to_execute",
    mode:"claim",
    network:claimedCandidate.network,
    claim:claimedResult.data??claimedResult,
    claimedAt:new Date().toISOString()
  });
  save("dashboard/agent-status.json",{
    stage:"claimed",
    stage_fa:"تسک Claim شد؛ آماده اجرای کار",
    task_id:claimedCandidate.id,
    task_title:claimedDetail.title??claimedDetail.name??null,
    reward_usd:Number(claimedDetail.reward??0)/1e6,
    network:claimedCandidate.network,
    updatedAt:new Date().toISOString()
  });
  process.exit(0);
}
