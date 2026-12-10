const BLOCKED_TERMS = [
  "bypass drm", "remove drm", "private video", "private account",
  "bypass login", "steal session", "password protected", "paywall bypass",
  "download without permission", "evade access control"
];

const ALLOWED_TASKS = new Set(["inspect", "download", "transcribe", "creator_pack"]);
const PROCESSING_TASKS = new Set(["download", "transcribe", "creator_pack"]);

export function reviewRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { allowed: false, code: "invalid_request", reason: "A valid task request is required.", vetoBy: "security-guardian" };
  }

  const description = typeof input.description === "string" ? input.description.toLowerCase() : "";
  const blocked = BLOCKED_TERMS.find(term => description.includes(term));
  if (blocked) {
    return { allowed: false, code: "policy_denied", reason: "The request appears to seek restricted access or access-control circumvention.", vetoBy: "security-guardian" };
  }

  if (typeof input.task !== "string" || !ALLOWED_TASKS.has(input.task)) {
    return { allowed: false, code: "unsupported_task", reason: "This task type is not registered.", vetoBy: "security-guardian" };
  }

  if (input.publicMedia !== true) {
    return { allowed: false, code: "public_media_required", reason: "Only publicly accessible media is in scope.", vetoBy: "security-guardian" };
  }

  if (PROCESSING_TASKS.has(input.task) && input.rightsConfirmed !== true) {
    return { allowed: false, code: "rights_confirmation_required", reason: "Confirm you have the rights or permission to use this media before processing it.", vetoBy: "security-guardian" };
  }

  return {
    allowed: true,
    code: "policy_passed",
    reason: "Initial deterministic checks passed; provider eligibility and platform permission must still be verified.",
    vetoBy: "security-guardian"
  };
}
