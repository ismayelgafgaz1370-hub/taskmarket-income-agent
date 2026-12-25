import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const minReward = Number(process.env.TASKMARKET_MIN_REWARD_USD ?? "1");
const maxStake = Number(process.env.TASKMARKET_MAX_STAKE_USD ?? "0");
const limit = Number(process.env.TASKMARKET_MAX_TASKS_PER_SCAN ?? "30");
const networks = ["base", "tempo"];

function cli(network, args) {
  const out = execFileSync("taskmarket", ["--network", network, ...args], { encoding: "utf8", env: process.env });
  return JSON.parse(out.trim().split("\n").filter(Boolean).at(-1));
}
function rewardUsd(task) {
  const n = Number(task.reward ?? task.rewardUsdc ?? task.rewardUsd ?? 0);
  return Number.isFinite(n) ? (n > 1000 ? n / 1e6 : n) : 0;
}

const tasks = [];
let tapStatus = { configured: false, verified: false, status: null };
try {
  const tap = cli("tempo", ["tap", "show"]);
  const d = tap.data ?? {};
  tapStatus = {
    configured: d.configured === true,
    verified: d.status?.resolves === true && d.status?.matches === true && d.status?.trust === "verified",
    status: d.status ?? null,
    keyId: d.keyId ?? null,
    enrolled: d.enrolled === true
  };
} catch (e) {
  tapStatus = { configured: false, verified: false, status: null, error: String(e.message ?? e) };
}
const networkErrors = {};
for (const network of networks) {
  for (const mode of ["claim", "bounty"]) {
    try {
      const list = cli(network, ["task", "list", "--status", "open", "--mode", mode, "--sort", "reward_desc", "--limit", String(limit)]);
      for (const task of (list.data?.tasks ?? list.data ?? [])) {
        tasks.push({ ...task, _mode: mode, _network: network });
      }
    } catch (e) {
      networkErrors[network] = String(e.message ?? e);
    }
  }
}

const uniqueTasks = [...new Map(tasks.map(t => [t._network + ":" + t.id, t])).values()];
const rejected = {};
const eligible = [];

for (const task of uniqueTasks) {
  const reward = rewardUsd(task);
  if (reward < minReward) { rejected.low_reward=(rejected.low_reward??0)+1; continue; }

  let detail, terms;
  try {
    detail=cli(task._network, ["task","get",task.id]);
    terms=cli(task._network, ["task","terms",task.id]);
  } catch {
    rejected.read_error=(rejected.read_error??0)+1;
    continue;
  }

  const t=detail.data??{};
  const st=terms.data??{};
  const stake=Number(st.stake??st.stakeAmount??st.requiredStake??0)/1e6;

  if (stake>maxStake) { rejected.stake_required=(rejected.stake_required??0)+1; continue; }
  if (t.taskVisibility==="private") { rejected.private=(rejected.private??0)+1; continue; }
  // Do not reject every task merely because it declares an identity requirement.
  // Taskmarket evaluates the worker's actual identity eligibility at gated actions;
  // for Claim we additionally require a live worker claim action below.
  const verifiedBy = Array.isArray(t.verifiedBy) ? t.verifiedBy : [];
  const needsTap = verifiedBy.includes("tap:identity:verified") || verifiedBy.some(v => String(v).startsWith("tap:"));
  const needsOtherVerification = verifiedBy.some(v => !String(v).startsWith("tap:"));
  if (needsOtherVerification) { rejected.verification_required=(rejected.verification_required??0)+1; continue; }
  if (needsTap && !tapStatus.verified) { rejected.tap_not_verified=(rejected.tap_not_verified??0)+1; continue; }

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
    mode:t.mode??task._mode,
    network:task._network
  });
}

eligible.sort((a,b) => {
  if (a.mode !== b.mode) return a.mode === "claim" ? -1 : 1;
  return b.reward_usd - a.reward_usd;
});

mkdirSync("dashboard",{recursive:true});
writeFileSync("dashboard/scan-status.json",JSON.stringify({
  mode:"multi_network_claim_or_bounty",
  networks,
  scanned:uniqueTasks.length,
  eligible:eligible.length,
  rejected,
  network_errors:networkErrors,
  tap_status:tapStatus,
  claim_count:eligible.filter(x=>x.mode==="claim").length,
  bounty_count:eligible.filter(x=>x.mode==="bounty").length,
  min_reward_usd:minReward,
  max_stake_usd:maxStake,
  generatedAt:new Date().toISOString(),
  candidates:eligible.slice(0,20)
},null,2)+"\n");

console.log(JSON.stringify({networks,scanned:uniqueTasks.length,eligible:eligible.length,claim_count:eligible.filter(x=>x.mode==="claim").length,bounty_count:eligible.filter(x=>x.mode==="bounty").length,rejected,network_errors:networkErrors,tap_status:tapStatus},null,2));
