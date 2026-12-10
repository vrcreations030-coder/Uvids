import test from "node:test";
import assert from "node:assert/strict";
import { selectEligibleProviders } from "../src/provider-router.js";

const providers = [
  { id: "provider-slow", display_name: "Slow Provider", status: "healthy", terms_reviewed_at: "2026-12-01", priority: 1, latency_ms: 900 },
  { id: "provider-fast", display_name: "Fast Provider", status: "healthy", terms_reviewed_at: "2026-12-01", priority: 2, latency_ms: 250 },
  { id: "provider-unreviewed", display_name: "Unreviewed", status: "healthy", terms_reviewed_at: null, priority: 99, latency_ms: 10 },
  { id: "provider-down", display_name: "Down", status: "degraded", terms_reviewed_at: "2026-12-01", priority: 99, latency_ms: 5 }
];

const capabilities = providers.map(provider => ({
  provider_id: provider.id,
  platform_id: "youtube",
  operation: "inspect",
  access_mode: "official_api",
  format: "metadata",
  status: "eligible",
  verified_at: "2026-12-02"
}));

test("selects only healthy providers with reviewed terms and verified matching capability", () => {
  const result = selectEligibleProviders({
    platformId: "youtube", operation: "inspect", accessMode: "official_api", format: "metadata",
    providers, capabilities
  });
  assert.equal(result.eligible, true);
  assert.equal(result.selected.id, "provider-fast");
  assert.deepEqual(result.failoverCandidates.map(item => item.id), ["provider-slow"]);
});

test("does not fail over across platform or operation boundaries", () => {
  const result = selectEligibleProviders({
    platformId: "instagram", operation: "download", accessMode: "official_api",
    providers, capabilities
  });
  assert.equal(result.eligible, false);
  assert.equal(result.reason, "no_eligible_provider");
});

test("does not use unverified or restricted capabilities", () => {
  const result = selectEligibleProviders({
    platformId: "youtube", operation: "inspect", accessMode: "public_page", providers,
    capabilities: [{ ...capabilities[0], access_mode: "public_page", status: "unverified" }]
  });
  assert.equal(result.eligible, false);
});

test("rejects incomplete routing requests", () => {
  const result = selectEligibleProviders({ platformId: "youtube", operation: "download" });
  assert.equal(result.eligible, false);
  assert.equal(result.reason, "invalid_route_request");
});
