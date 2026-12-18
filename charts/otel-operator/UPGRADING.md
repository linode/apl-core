# Upgrade guidelines

## 0.131.0 to 0.132.0

The chart now supports separate `registry` and `repository` values for Operator-managed images, along with `global.imageRegistry`. A non-empty global registry takes precedence over per-image registries. When the per-image registry is empty, the chart uses `ghcr.io` for its default repositories.

Recognized fully qualified legacy references (with the per-image registry omitted, empty, or set to `ghcr.io`) are preserved as-is when no global override is set. Custom path-only repositories with an empty per-image registry retain their previous rendering when no global override is set. With a non-empty `global.imageRegistry`, the chart prefixes the legacy repository value as-is, including any registry host already in it. This also applies to values carried forward with Helm's `--reuse-values`.

For new custom path-only repository values, set the per-image registry explicitly to the intended host, such as `ghcr.io` or `docker.io`. When `global.imageRegistry` is empty, leaving the registry empty on a customized repository preserves its previous rendering; a non-empty `global.imageRegistry` takes precedence.

## 0.129.x to 0.130.0

This chart updates the OpenTelemetry Operator to 0.164.0.

- The `OpenTelemetryCollector` `opentelemetry.io/v1alpha1` API is no longer served. Update manifests and clients to use `opentelemetry.io/v1beta1`. When migrating a manifest, note that `spec.config` changes from a YAML string to a structured object. See the [upstream CRD documentation](https://github.com/open-telemetry/opentelemetry-operator/blob/v0.164.0/docs/reference/crd-changelog.md#structured-configuration) for an example. If your cluster contains older resources, also review the CRD's stored versions and any migration steps needed for your cluster.
- The default .NET auto-instrumentation image no longer supports .NET 8 and .NET 9. Workloads using those versions can specify a compatible image using `spec.dotnet.image` in their `Instrumentation` resource.

See the [Operator 0.164.0 release notes](https://github.com/open-telemetry/opentelemetry-operator/releases/tag/v0.164.0) for details.

## 0.124.1 to 0.125.0

`manager.targetAllocatorImage` now defaults to `repository: ghcr.io/open-telemetry/opentelemetry-operator/target-allocator` and `tag: 0.160.0`, so by default the chart passes `--target-allocator-image` to the Operator. You can now override only `manager.targetAllocatorImage.repository`, for example to use a private registry, and keep the default tag.

The Operator applies its configuration from the config file first, then environment variables, then command-line flags, so the command-line flag takes precedence. If you currently set the Target Allocator image through `manager.config` (`targetallocator-image`) or the `RELATED_IMAGE_TARGET_ALLOCATOR` environment variable, either:

- move the override to `manager.targetAllocatorImage.repository` and `manager.targetAllocatorImage.tag`, or
- set both `manager.targetAllocatorImage.repository` and `manager.targetAllocatorImage.tag` to `""` to keep using the config file or environment variable.

Setting only one of these two values to `""` fails rendering. An image set in a TargetAllocator resource's `spec.image` still takes precedence over all of these.

## 0.115.x to 0.116.0

The deprecated `manager.featureGates` value has been removed. It was replaced by `manager.featureGatesMap` back in 0.72.1, and setting it now fails schema validation.

If you still rely on `manager.featureGates`, move each gate into `manager.featureGatesMap` before upgrading:

```yaml
# before
manager:
  featureGates: "operator.golang.flags"

# after
manager:
  featureGatesMap:
    operator.golang.flags: true
```

## 0.109.x to 0.110.0

### Migration from kube-rbac-proxy to controller-runtime metrics

The OpenTelemetry Operator (v0.142.0+) has removed its dependency on kube-rbac-proxy. Metrics authentication is now handled by controller-runtime's built-in implementation.

**Breaking Change:** The `kubeRBACProxy` configuration section has been removed. Metrics configuration is now under `manager.metrics` and `manager.ports.metricsPort`.

**Migration Guide:**

If you were using the default configuration (`kubeRBACProxy.enabled: true`), no action is required. The new default (`manager.metrics.secure: true`) provides authenticated metrics on port 8443.

If you need unauthenticated metrics access, update your values.yaml:

```yaml
# OLD (no longer supported)
kubeRBACProxy:
  enabled: true
  ports:
    proxyPort: 8443

# NEW
manager:
  ports:
    metricsPort: 8080
  metrics:
    secure: false
```

If you also have the ServiceMonitor enabled, you will need to override the default `metricsEndpoints` to use plain HTTP:

```yaml
manager:
  serviceMonitor:
    enabled: true
    metricsEndpoints:
      - port: metrics
```

**Key Changes:**
- Deployment now has 1 container (manager only) instead of 2
- Metrics port configured via `manager.ports.metricsPort` (default: 8443)
- RBAC: ClusterRole for `/metrics` access only created when `manager.metrics.secure: true`
- TLS certificates: Auto-generated if not provided when secure mode is enabled
- ServiceMonitor defaults to HTTPS scraping with bearer token auth to match the secure default

For more details, see [upstream PR #4576](https://github.com/open-telemetry/opentelemetry-operator/pull/4576).

## 0.86.4 to 0.87.0

In the v0.123.1 Collector release we stopped pushing images to Dockerhub due to how their new rate limit changes affected our CI. If you're using the dockerhub repository (`otel/`) for the image you should switch to `ghcr.io/open-telemetry/opentelemetry-collector-releases/` instead. See https://github.com/open-telemetry/community/issues/2641 for more details.

## 0.84.2 to 0.85.0

The `operator.observability.prometheus` feature gate is stable and may no longer be configured in `manager.featureGatesMap`.

## 0.79.0 to 0.80.0

Prior to 0.80.0, this chart included resource requests and limits for the OpenTelemetry Operator manager pod. These values were set to `100m` and `128Mi` respectively. In 0.78.0, these values have been removed from the chart. If you were relying on these values, you can set them in your `values.yaml` file. For example:

```yaml
manager:
  resources:
    limits:
      cpu: 100m
      memory: 128Mi
    requests:
      cpu: 100m
      memory: 64Mi

kubeRBACProxy:
  resources:
    limits:
      cpu: 500m
      memory: 128Mi
    requests:
      cpu: 5m
      memory: 64Mi
```

## 0.74.0 to 0.74.1

Prior to 0.72.1, feature gates could be enabled via the `manager.featureGates` property. As feature gates may require extra configuration to work properly, e.g. deploying extra permissions on the ClusterRole, the chart has been updated to make use of the `manager.featureGatesMap` property which allows the chart to smartly configure feature gates. If the `manager.featureGatesMap` property is set, the old `manager.featureGates` property will be ignored.

## 0.57.0 to 0.58.0

OpenTelemetry Operator [0.99.0](https://github.com/open-telemetry/opentelemetry-operator/releases/tag/v0.99.0) includes a new version of the `OpenTelemetryCollector` CRD. See [this document][v1beta1_migration] for upgrade instructions for the new Operator CRD. Please make sure you also follow the [helm upgrade instructions](./UPGRADING.md#0560-to-0570) for helm chart 0.57.0.

## 0.56.0 to 0.57.0

This Chart now installs CRDs as templates. If you were managing CRDs separately by using the `--skip-crds` Helm flag, you need to set `crds.create=false` in your values.yaml.

The reason for this change is OpenTelemetry Operator rolling out a new version of the OpenTelemetryCollector CRD. For information
about this, see the [following document](https://github.com/open-telemetry/opentelemetry-operator/blob/main/docs/crd-changelog.md#opentelemetrycollectoropentelemetryiov1beta1). The new CRD version includes a conversion webhook, which needs to reference a namespaced webhook Service, and therefore needs to include the release namespace. See [the following issue](https://github.com/open-telemetry/opentelemetry-helm-charts/issues/1167) for more information on the CRD change.

As a result, manual steps are necessary to convince Helm to manage existing CRDs. This involves adding some annotations and labels, and needs to
be done before upgrading - otherwise the upgrade will fail.

Set `RELEASE_NAME` and `RELEASE_NAMESPACE` to the values you're using for your Helm release, respectively:

```bash
RELEASE_NAME=my-opentelemetry-operator
RELEASE_NAMESPACE=opentelemetry-operator-system
kubectl annotate crds instrumentations.opentelemetry.io opentelemetrycollectors.opentelemetry.io opampbridges.opentelemetry.io \
  meta.helm.sh/release-name=${RELEASE_NAME} \
  meta.helm.sh/release-namespace=${RELEASE_NAMESPACE}
kubectl label crds instrumentations.opentelemetry.io opentelemetrycollectors.opentelemetry.io opampbridges.opentelemetry.io app.kubernetes.io/managed-by=Helm
```

You can also delete the CRDs and let Helm recreate them, but doing so will also delete any Custom Resources in your cluster.

## 0.55.3 to 0.56.0

> [!WARNING]
> As part of working towards using the [OpenTelemetry Collector Kubernetes Distro](https://github.com/open-telemetry/opentelemetry-collector-releases/tree/main/distributions/otelcol-k8s) by default, the chart now requires users to explicitly set a collector image repository. If you are already explicitly setting a collector image repository this breaking change does not affect you.

If you are using a OpenTelemetry Community distribution of the Collector we recommend you use `otel/opentelemetry-collector-k8s`, but carefully review the [components included in this distribution](https://github.com/open-telemetry/opentelemetry-collector-releases/blob/main/distributions/otelcol-k8s/manifest.yaml) to make sure it includes all the components you use in your configuration. In the future this distribution will become the default image used for the chart.

You can use the OpenTelemetry Collector Kubernetes Distro by adding these lines to your values.yaml:

```yaml
manager:
  collectorImage:
    repository: "otel/opentelemetry-collector-k8s"
```

If you want to stick with using the Contrib distribution, add these lines to your values.yaml:

```yaml
manager:
  collectorImage:
    repository: "otel/opentelemetry-collector-contrib"
```

For more details see [#1153](https://github.com/open-telemetry/opentelemetry-helm-charts/issues/1153).

## <0.54.0 to 0.55.2

> **_NOTE:_**  Versions 0.54.0 to 0.55.1 of the opentelemetry-operator helm chart should be avoided if providing user-managed certificates as file paths.

[Changes to functionality, and variable names used for providing user-managed webhook certificates](https://github.com/open-telemetry/opentelemetry-helm-charts/pull/1121)

Below variables have been renamed to be consistent with the chart's naming format. v0.54.0 also has a bug fix which makes the chart now read the contents of the file paths provided by these variables, instead of just using the value of the variables.
```
admissionWebhooks.ca_file -> admissionWebhooks.caFile
admissionWebhooks.cert_file -> admissionWebhooks.certFile
admissionWebhooks.key_file -> admissionWebhooks.keyFile
```

## <0.50.0 to 0.50.0

Additional properties are not allowed anymore, so care must be taken that no old or misspelled ones are present anymore.
`helm show values open-telemetry/opentelemetry-operator --version 0.50.0` can be used to list the allowed values.

## <0.42.3 to 0.42.3

A type of flag `autoGenerateCert` has been changed, now it is an object with two attributes `enabled` and `recreate`.
If you previously set `autoGenerateCert` to `true` or `false` you have to set `autoGenerateCert.enabled` accordingly.

## <0.35.0 to 0.35.0
OpenTelemetry Operator [0.82.0](https://github.com/open-telemetry/opentelemetry-operator/releases/tag/v0.82.0) includes a change that allows setting the management state of custom resources [PR 1888](https://github.com/open-telemetry/opentelemetry-operator/pull/1888). Since helm doesn't upgrade CRDs ([documented](https://github.com/open-telemetry/opentelemetry-helm-charts/tree/main/charts/opentelemetry-operator#upgrade-chart)) it is critical to manually update CRDs from chart `0.35.0` or above, possibly using [this procedure](https://github.com/open-telemetry/opentelemetry-helm-charts/issues/69#issuecomment-1567285625).  If this step isn't taken existing otelcol CRs won't be reconciled by the operator.

## 0.27 to 0.28
[Allow using own self-signed certificate](https://github.com/open-telemetry/opentelemetry-helm-charts/pull/760)

A new flag `admissionWebhooks.autoGenerateCert` has been added. If you want to keep benefiting from the helm generated certificate as in previous versions, you must set `admissionWebhooks.certManager.enabled` to `false` and `admissionWebhooks.autoGenerateCert` to `true`.

## 0.21 to 0.22.0
Kubernetes resource names will now use `{{opentelemetry-operator.fullname}}` as the default value which will change the name of many resources.
Some CI/CD tools might create duplicate resources when upgrading from an older version because of this change.
`fullnameOverride` can be used to keep `deployment` resource consistent with the same name during an upgrade.

## 0.16.0 to 0.17.0

The v0.17.0 helm chart version changes OpenTelemetry Collector image to the contrib version. If you want to use the core version, set `manager.collectorImage.repository` to `otel/opentelemetry-collector`.

## 0.15.0 to 0.16.0

Jaeger receiver no longer supports remote sampling. To be able to perform an update, it must be deactivated or replaced by a configuration of the [jaegerremotesampling](https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/v0.61.0/extension/jaegerremotesampling) extension.<br/>
It is important that the `jaegerremotesampling` extension and the `jaegerreceiver` do not use the same port.<br/>To increase the collector version afterwards, the update must be triggered again by restarting the operator. Alternatively, the `OpenTelemetryCollector` CRD can be re-created. [otel-contrib#14707](https://github.com/open-telemetry/opentelemetry-collector-contrib/issues/14707)

## 0.13.0 to 0.14.0

[Allow byo webhooks and cert](https://github.com/open-telemetry/opentelemetry-helm-charts/pull/411)

The ability to use admission webhooks has been moved from `admissionWebhooks.enabled` to `admissionWebhooks.create` as it now supports more use cases.

In order to completely disable admission webhooks you need to explicitly set the environment variable `ENABLE_WEBHOOKS: "false"` in `.Values.manager.env` .

[v1beta1_migration]: https://github.com/open-telemetry/opentelemetry-operator/blob/main/docs/crd-changelog.md#opentelemetrycollectoropentelemetryiov1beta1
