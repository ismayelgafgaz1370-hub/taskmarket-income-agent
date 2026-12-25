import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const minReward = Number(process.env.TASKMARKET_MIN_REWARD_USD ?? "1");
const maxStake = Number(process.env.TASKMARKET_MAX_STAKE_USD ?? "0");
const limit = Number(process.env.TASKMARKET_MAX_TASKS_PER_SCAN ?? "30");

function cli(args) {
  const out = execFileSync("taskmarket", args, { encoding: "utf8", env: process.env });
  return JSON.parse(out.trim().split("\n").filter(Boolean).at(-1));
}
function rewardUsd(task) {
  const n = Number(task.reward ?? task.rewardUsdc ?? task.rewardUsd ?? 0);
  return Number.isFinite(n) ? (n > 1000 ? n / 1e6 : n) : 0;
}

const lists = ["claim","bounty"].map(mode => cli(["task","list","--status","open","--mode",mode,"--sort","reward_desc","--limit",String(limit)]));
const tasks = lists.flatMap((list, i) => (list.data?.tasks ?? list.data ?? []).map(task => ({...task, _mode: ["claim","bounty"][i]})));
const uniqueTasks = [...new Map(tasks.map(t => [t.id, t])).values()];
const rejected = {};
const eligible = [];

for (const task of uniqueTasks) {
  const reward = rewardUsd(task);
  if (reward < minReward) { rejected.low_reward=(rejected.low_reward??0)+1; continue; }

  let detail, terms;
  try {
    detail=cli(["task","get",task.id]);
    terms=cli(["task","terms",task.id]);
  } catch {
    rejected.read_error=(rejected.read_error??0)+1;
    continue;
  }

  const t=detail.data??{};
  const st=terms.data??{};
  const stake=Number(st.stake??st.stakeAmount??st.requiredStake??0)/1e6;

  if (stake>maxStake) { rejected.stake_required=(rejected.stake_required??0)+1; continue; }
  if (t.taskVisibility==="private") { rejected.private=(rejected.private??0)+1; continue; }
  if (Array.isArray(t.identity)&&t.identity.length) { rejected.worker_requirements=(rejected.worker_requirements??0)+1; continue; }
  if (Array.isArray(t.verifiedBy)&&t.verifiedBy.length) { rejected.verification_required=(rejected.verification_required??0)+1; continue; }

  const artifacts=t.deliverable?.artifacts??[];
  if (artifacts.some(a=>a.kind==="pull_request")) { rejected.pull_request=(rejected.pull_request??0)+1; continue; }

  eligible.push({
    id:t.id,
    title:t.title??t.name??String(t.description??"").slice(0,100),
    description:t.description??"",
    reward_usd:reward,
    stake_usd:stake,
    expiryTime:t.expiryTime??null,
    deliverable:t.deliverable??null,
    pendingActions:t.pendingActions??[],
    mode:t.mode??task._mode
  });
}

mkdirSync("dashboard",{recursive:true});
writeFileSync("dashboard/scan-status.json",JSON.stringify({
  mode:"claim_or_bounty",
  scanned:uniqueTasks.length,
  eligible:eligible.length,
  rejected,
  min_reward_usd:minReward,
  max_stake_usd:maxStake,
  generatedAt:new Date().toISOString(),
  candidates:eligible.slice(0,10)
},null,2)+"\n");

console.log(JSON.stringify({scanned:uniqueTasks.length,eligible:eligible.length,rejected},null,2));
