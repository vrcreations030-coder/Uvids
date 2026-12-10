const BLOCKED_TERMS = [
  "bypass drm", "remove drm", "private video", "private account",
  "bypass login", "steal session", "password protected", "paywall bypass",
  "download without permission", "evade access control"
];

const TASK_PLANS = {
  inspect: ["security-guardian", "platform-intelligence"],
  download: ["security-guardian", "platform-intelligence", "api-router", "media-extraction", "media-processing"],
  transcribe: ["security-guardian", "platform-intelligence", "api-router", "transcript-ai"],
  creator_pack: ["security-guardian", "platform-intelligence", "transcript-ai", "creator-ai", "visual-intelligence"]
};

export function evaluatePolicy(input) {
  const task = typeof input.task === "string" ? input.task : "";
  const description = typeof input.description === "string" ? input.description.toLowerCase() : "";
  if (!Object.hasOwn(TASK_PLANS, task)) return { allowed: false, code: "unsupported_task", reason: "This task type is not registered." };
  if (input.publicMedia !== true) return { allowed: false, code: "public_media_required", reason: "Only publicly accessible media is in scope." };
  if (task !== "inspect" && input.rightsConfirmed !== true) return { allowed: false, code: "rights_confirmation_required", reason: "Confirm you have the rights or permission to use this media before processing it." };
  const blocked = BLOCKED_TERMS.find(term => description.includes(term));
  if (blocked) return { allowed: false, code: "policy_denied", reason: "The request appears to seek restricted access or access-control circumvention." };
  return { allowed: true, code: "policy_passed", reason: "Initial request policy checks passed; provider and rights checks are still required." };
}

export function createPlan(input) {
  const policy = evaluatePolicy(input);
  if (!policy.allowed) return { accepted: false, state: "blocked", policy, tasks: [] };
  const agentIds = TASK_PLANS[input.task];
  const tasks = agentIds.map((agentId, index) => ({
    taskId: input.task + "-" + (index + 1),
    agentId,
    sequence: index + 1,
    state: "planned"
  }));
  return {
    accepted: true,
    state: "planned",
    policy,
    tasks,
    executionStarted: false,
    note: "This is a validated task plan only. No agent, provider, or media worker has been executed."
  };
}
