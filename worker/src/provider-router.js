export function selectEligibleProviders(input) {
  const { platformId, operation, accessMode, format = null } = input || {};
  if (![platformId, operation, accessMode].every(value => typeof value === "string" && value.length > 0)) {
    return { eligible: false, reason: "invalid_route_request", selected: null, failoverCandidates: [] };
  }

  const providers = Array.isArray(input.providers) ? input.providers : [];
  const capabilities = Array.isArray(input.capabilities) ? input.capabilities : [];
  const eligible = capabilities
    .filter(capability =>
      capability.platform_id === platformId &&
      capability.operation === operation &&
      capability.access_mode === accessMode &&
      capability.status === "eligible" &&
      Boolean(capability.verified_at) &&
      (format === null || capability.format === format)
    )
    .map(capability => {
      const provider = providers.find(item =>
        item.id === capability.provider_id &&
        item.status === "healthy" &&
        Boolean(item.terms_reviewed_at)
      );
      if (!provider) return null;
      return {
        id: provider.id,
        name: provider.display_name,
        adapterKey: provider.adapter_key,
        priority: Number.isFinite(provider.priority) ? provider.priority : 0,
        latencyMs: Number.isFinite(provider.latency_ms) ? provider.latency_ms : Number.MAX_SAFE_INTEGER
      };
    })
    .filter(Boolean);

  const unique = [...new Map(eligible.map(provider => [provider.id, provider])).values()];
  unique.sort((a, b) => b.priority - a.priority || a.latencyMs - b.latencyMs || a.id.localeCompare(b.id));
  if (!unique.length) return { eligible: false, reason: "no_eligible_provider", selected: null, failoverCandidates: [] };
  return {
    eligible: true,
    reason: "capability_and_terms_checks_passed",
    selected: unique[0],
    failoverCandidates: unique.slice(1)
  };
}
