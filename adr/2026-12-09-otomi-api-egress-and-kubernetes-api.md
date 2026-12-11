# otomi-api egress and Kubernetes API access

- Status: accepted

## Context and Problem Statement

The platform's API server "otomi-api" can under some circumstances make requests on behalf of users besides expected calls to platform services. For example, testing a repository connection URL can target any internal host. However, it needs external HTTPS and SSH access, as well as access to platform services and the Kubernetes API.
This has been flagged by security audits. The aim for changing this with egress control of the pod is to reduce server-side request forgery (SSRF) into the cluster and cloud metadata services without breaking those functions.

The Kubernetes API is a special case: a pod normally connects to the `default/kubernetes` Service, but most pods enforce NetworkPolicy on pod-level, which often does not exist in the cluster. Therefore IP addresses need to be discovered for the egress policy.

## Decision

When `apps.otomi-api.networkPolicies.enabled` is enabled, in addition to the existing ingress rules, egress rules are added to the [NetworkPolicy for the platform API](../charts/apl-network-policies/templates/networkpolicies/otomi-api.yaml). Egress allows:

- DNS over TCP and UDP port 53 to pods in `kube-system` (essential for cluster DNS resolution).
- TCP 15012 to `istiod` pods in `istio-system` (essential for Istio mTLS).
- The Istio ingress gateway for the platform, which is required for calling any internal service through its public hostname, e.g. Gitea or Harbor.
- Where enabled, Gitea, git-server, Dex and Harbor pods on their respective application ports.
- TCP ports 443 and 22 to IPv4 and IPv6 destinations, except the configured private, CGNAT and link-local IPv4 ranges and IPv6 ULA range.
- The discovered Kubernetes API Service backend IPs as individual `/32` or `/128` `ipBlock`s on the discovered TCP backend port, because the API pod does need to make calls to the Kubernetes API.

For Linode enterprise tier, the chart additionally renders a CiliumNetworkPolicy allowing the `kube-apiserver` entity on the resolved port, or port 6443 if it is absent. This complements the standard NetworkPolicy; it does not replace its other allowances. Cilium's entity identifies API servers, because Cilium appears to not enforce the IP block for internal pods.

### Populating the API endpoint values

When Helmfile values are loaded, they are enhanced with Git credentials and now also with the Kubernetes API endpoint's IP addresses and port.
It lists EndpointSlices in `default` with `kubernetes.io/service-name=kubernetes`, using the active Kubernetes client configuration of the apl-operator. It takes the first address of each endpoint not explicitly marked unready, deduplicates and sorts the addresses, and takes the first available first port from the slices. If both addresses and a port are found, it sets `cluster.apiServerIps` and `cluster.apiServerPort`, replacing manually-supplied or earlier values.

Any change is committed back to `$ENV_DIR/env/settings/cluster.yaml`. This persists discovered values in the repository as a last-known snapshot. It is an exception to the usual separation of user input and derived values, and a values load can therefore write to the repository. The values template passes the fields to the policy chart. `cluster.apiServer`, used for downloaded kubeconfigs, is a separate setting and is not the discovery source.

On an API error or an empty result, discovery logs the failure and keeps the existing values. If an IP list exists without a port, 6443 is filled in memory before discovery. That fallback alone does not trigger a write. In `NODE_ENV=test`, discovery is skipped and fixture values are retained. The operator re-evaluates values during apply and periodic reconciliation, not through an EndpointSlice watch. Policy updates are not instantaneous and depend on ArgoCD applying the change from the `apl-network-policies` chart.

### Is an EndpointSlice universally sufficient?

No. The slices describe the backends advertised for the `default/kubernetes` Service, not necessarily every physical API server or the address seen by policy enforcement. A provider can implement Service routing differently, and the Service VIP or a different destination can be visible at the enforcement point. Kubernetes explicitly leaves the ordering of address translation and NetworkPolicy processing undefined across implementations. The API client may also use a different endpoint from the Service. EndpointSlices may be absent, inaccessible due to RBAC or API failure, stale, or changed between reconciliations.

The current resolver also assumes a single common port: it selects only the first port of the first slice that has one and applies it to every collected IP. It does not associate each slice's port with its endpoints, and it takes only the first address per endpoint. Slices with different ports or unsupported address types therefore need additional handling. It excludes endpoints marked unready even though a Service proxy can use serving, terminating endpoints when all available endpoints are terminating. IPv4 and IPv6 slices are collected, but correctness still depends on what the CNI routes and matches. EndpointSlice discovery requires permission to list those resources in `default` and cannot recover if the discovering process itself cannot reach the API. The discovered information is not validated for connectivity.

Aforementioned limitations were accepted to limit the scope and implementation complexity of the discovery process. Despite these limitations, these are the tested configurations for the supported providers and CNI implementations. The operator logs a warning if discovery fails, and the policy chart renders without the API-specific `ipBlock` rule.

## Considered Options

- **Allow the Service ClusterIP and Service port.** Simpler and stable while the Service exists, but not portable: some implementations enforce after translation, when the backend IP and port are visible instead. Conversely, allowing only backends is not guaranteed to work where policy sees the VIP.
- **Allow fixed API IPs or provider CIDRs and ports.** Works when the provider supplies stable, documented addresses and policy matches them. This is not the case on our LKE implementations. It requires provider-specific configuration and rotation management; broad CIDRs allow more than the API. Manually supplied values in this implementation are overwritten when discovery succeeds.
- **Looking up the address and port during bootstrap.** While the port is usually stable, the address may change and is usually not documented.
- **Keeping discovered values out of the values repository.** This would require a separate storage mechanism, and the operator would need to be able to write to it. If not storing them at all, any temporary issue of the operator to discovering the addresses would need extra measures to avoid blocking API access. It would also make it harder to inspect and audit the discovered values without logging them each time.

## Limitations and consequences

- This is a risk reduction, not a complete SSRF boundary. NetworkPolicy allows traffic for the entire pod, not by caller or request purpose. User-driven requests can potentially reach any allowed API or platform endpoint, including through allowed gateways. Therefore, authentication and authorization remain necessary. The public-address rule permits ports 443 and 22, not HTTPS and SSH protocol validation, and public or non-excluded cluster addresses are not inherently blocked.
- The IPv4 exceptions do not cover every special-use range, and the IPv6 rule excludes ULA but not IPv6 link-local addresses. DNS access is allowed to all pods in `kube-system` on port 53.
- If no endpoint is resolved and none is stored, the API-specific `ipBlock` rule is omitted; the remaining egress policy is still rendered when the policy is enabled. API access may nevertheless work through another matching allowance, including the enterprise Cilium entity or public egress. Stale values can instead block a rotated API endpoint or continue allowing an old address. A manual fallback only lasts until discovery succeeds.
- Cilium CIDR rules do not normally select Cilium-managed pods or node IPs; the entity is currently enabled only for Linode enterprise, so other Cilium deployments must be verified separately. Local-node traffic and implementation-specific policy behavior can also limit isolation.
