import { reviewRequest } from "./security-guardian.js";

const TASK_PLANS = {
  inspect: ["security-guardian", "platform-intelligence", "api-router"],
  download: ["security-guardian", "platform-intelligence", "api-router", "media-extraction", "media-processing", "quality-assurance"],
  transcribe: ["security-guardian", "platform-intelligence", "api-router", "transcript-ai"],
  creator_pack: ["security-guardian", "platform-intelligence", "transcript-ai", "creator-ai", "visual-intelligence"]
};

export function evaluatePolicy(input) {
  return reviewRequest(input);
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
