# Gitea webhook and egress restrictions

- Status: accepted

## Context and Problem Statement

A user who can manage a Gitea repository can add a webhook with any URL, and Gitea sends the request from inside the cluster. Gitea ran with `ALLOWED_HOST_LIST: "*"` and had no egress policy, so a webhook could reach internal services and the cloud metadata address (SSRF).

## Decision

We restrict Gitea in two layers.

- **The allow-list decides where webhooks may go.** `ALLOWED_HOST_LIST` is `external,el-gitea-webhook-*.team-*.svc.cluster.local`: public addresses and the Tekton event listeners that trigger builds. Gitea checks the resolved IP, so a public name that points to a private address is refused.
- **A NetworkPolicy limits what the Gitea pod can reach at all.** It allows DNS, istiod, the ingress gateways, the Gitea database, Valkey, Tekton event listeners, and public addresses on ports 443 and 53. It follows the existing `apps.gitea.networkPolicies.enabled` switch.

Both are needed. The NetworkPolicy cannot tell a webhook from other Gitea traffic, so alone it would still let a webhook reach the database. The allow-list does not cover everything that runs in the pod.

Gitea does not check the IP when the host name is on the allow-list, so an `ExternalName` Service with an allowed name can point a webhook to localhost in the Gitea pod. For public names it does check the IP, but the Istio sidecar then picks the destination from the Host header, so a `ServiceEntry` can do the same. Either way a team would reach ports in the Gitea pod, such as the Envoy admin port, that a NetworkPolicy cannot isolate. Two things block the ways a team could do this: a `ValidatingAdmissionPolicy` refuses Services named `el-gitea-webhook-*` with type `ExternalName`, and the team ArgoCD project blocks `ServiceEntry` and `WorkloadEntry`, next to the `VirtualService`, `Sidecar`, `Gateway`, `Endpoints` and `EndpointSlice` kinds it already blocked. Direct `kubectl` is covered by the built-in `admin` role teams get in their namespace: it cannot write `Endpoints` or `EndpointSlice` and has no Istio CRD rights, so the only resource a team can still create directly is an `ExternalName` Service, which the `ValidatingAdmissionPolicy` catches.

The egress policy is separate from `gitea-platform-policy`, which selects every pod in the namespace. The database and backup pods need the Kubernetes API, whose address differs per provider.

## Considered Options

- **Only `external`,** the default of Gitea. Not chosen, because it blocks the Tekton event listeners.
- **Only Tekton.** Not chosen, because it breaks webhooks to public services such as Slack.
- **Egress rules for the whole namespace.** Not chosen. They need the Kubernetes API address, and the database and backup pods do not send webhooks.

## Consequences

- After an upgrade, existing webhooks to other internal addresses stop working, and so does Gitea traffic to public ports other than 443, such as `http://` webhooks or `http://` migrations. If Gitea mail is configured (the SMTP host goes through `_rawValues`), outbound SMTP is blocked too; its port needs an extra NetworkPolicy.
- To allow another internal webhook target, an admin must extend `ALLOWED_HOST_LIST` through `apps.gitea._rawValues` and add a NetworkPolicy for the Gitea pod in `env/manifests/namespaces/gitea`. The `_rawValues` entry replaces the whole list, so the two default entries must be repeated. For another public port, only the extra NetworkPolicy is needed.
- Teams can no longer create `ServiceEntry` or `WorkloadEntry` through their own ArgoCD gitops, and an existing team app that contains one stops syncing. Team egress to public hosts is still set through the team's network policies, which the platform applies from the `team-ns` chart, not through the team's own ArgoCD project.
- Webhooks can still reach platform services through their public hostnames, as any internet user can.
- The egress policy uses the blocked ranges under `otomiApi` in `values/apl-network-policies/apl-network-policies.gotmpl`. Removing them there would open all internal addresses on port 443.
