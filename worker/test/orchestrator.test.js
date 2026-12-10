import test from "node:test";
import assert from "node:assert/strict";
import { createPlan, evaluatePolicy } from "../src/orchestrator.js";

test("rejects requests that do not explicitly declare public media", () => {
  const result = createPlan({ task: "download", publicMedia: false, description: "public clip" });
  assert.equal(result.accepted, false);
  assert.equal(result.policy.code, "public_media_required");
});

test("denies requests seeking DRM or access-control circumvention", () => {
  const result = evaluatePolicy({ task: "download", publicMedia: true, description: "please bypass DRM" });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "policy_denied");
});

test("creates a plan but does not execute agents", () => {
  const result = createPlan({ task: "creator_pack", publicMedia: true, description: "create a summary from my permitted public clip" });
  assert.equal(result.accepted, true);
  assert.equal(result.state, "planned");
  assert.equal(result.executionStarted, false);
  assert.deepEqual(result.tasks.map(task => task.agentId), [
    "security-guardian", "platform-intelligence", "transcript-ai", "creator-ai", "visual-intelligence"
  ]);
});

test("rejects unknown task types", () => {
  const result = createPlan({ task: "magic", publicMedia: true });
  assert.equal(result.accepted, false);
  assert.equal(result.policy.code, "unsupported_task");
});
