import { OtomiDebugger } from '../debug'
import { k8s } from '../k8s'
import { removeApplication } from '../../cmd/apply-as-apps'
import { removeTtyRoleBindings } from './remove-tty-rolebindings'
import { detectAndRestartOutdatedIstioSidecars } from './restart-istio-sidecars'
import { restartGrafanaOnOwnDexClient } from './restart-grafana-oidc'
import { stripOversizedLastAppliedAnnotations } from './strip-oversized-annotations'
import { ApiException, PatchStrategy, setHeaderOptions } from '@kubernetes/client-node'
import { ARGOCD_APP_PARAMS } from '../constants'

export interface RuntimeUpgradeContext {
  debug: OtomiDebugger
}

export interface RuntimeUpgradeApplication {
  pre?: (context: RuntimeUpgradeContext) => Promise<void>
  post?: (context: RuntimeUpgradeContext) => Promise<void>
}

export interface RuntimeUpgrade {
  version: string
  applications?: Record<string, RuntimeUpgradeApplication>
  pre?: (context: RuntimeUpgradeContext) => Promise<void>
  post?: (context: RuntimeUpgradeContext) => Promise<void>
}

export type RuntimeUpgrades = Array<RuntimeUpgrade>

/**
 * Runtime upgrades defined in TypeScript with compile-time type safety.
 * Each upgrade operation receives a context object with debug logger, deployment state, values, and dry-run flag.
 */
export const runtimeUpgrades: RuntimeUpgrades = [
  {
    version: '6.3.0',
    pre: async ({ debug }) => {
      await stripOversizedLastAppliedAnnotations().catch((e) => debug.warn('Failed to strip oversized annotations:', e))
    },
  },
  {
    version: '6.4.0',
    post: async ({ debug }) => {
      // Wait until all Applications have been applied, but do not wait for sync.
      // Delete Gitea deployment and Valkey, as ArgoCD fails to update it incrementally after migrating secrets to generated ones.
      try {
        await k8s.app().deleteNamespacedDeployment({ name: 'gitea', namespace: 'gitea' })
      } catch (e) {
        if (!(e instanceof ApiException && e.code === 404)) {
          debug.warn('Failed to delete Gitea deployment:', e)
        }
      }
      try {
        await k8s.app().deleteNamespacedStatefulSet({ name: 'gitea-valkey-primary', namespace: 'gitea' })
      } catch (e) {
        if (!(e instanceof ApiException && e.code === 404)) {
          debug.warn('Failed to delete Gitea Valkey StatefulSet:', e)
        }
      }
    },
  },
  {
    version: '6.4.3',
    applications: {
      'istio-system-istiod': {
        post: async () => {
          await detectAndRestartOutdatedIstioSidecars(k8s.core())
        },
      },
    },
  },
  {
    version: '6.5.0',
    pre: async ({ debug }) => {
      await removeTtyRoleBindings().catch((e) => debug.warn('Failed to remove tty RoleBindings:', e))
    },
    post: async () => {
      // otomi-operator is replaced by ExternalSecrets.
      await removeApplication('otomi-operator-otomi-operator')
    },
  },
  {
    version: '6.6.0',
    post: async ({ debug }) => {
      await restartGrafanaOnOwnDexClient(k8s.app(), k8s.core()).catch((e) =>
        debug.warn('Failed to restart Grafana for its Dex client:', e),
      )
    },
  },
  {
    version: '7.0.0',
    pre: async ({ debug }) => {
      // Drop the finalizer first: a cascade delete would remove the RabbitMQ CRDs and every team RabbitmqCluster.
      const app = { ...ARGOCD_APP_PARAMS, name: 'rabbitmq-rabbitmq' }
      try {
        await k8s
          .custom()
          .patchNamespacedCustomObject(
            { ...app, body: { metadata: { finalizers: null } } },
            setHeaderOptions('Content-Type', PatchStrategy.MergePatch),
          )
        await k8s.custom().deleteNamespacedCustomObject(app)
      } catch (e) {
        if (!(e instanceof ApiException && e.code === 404)) debug.warn('Failed to detach rabbitmq app:', e)
      }
    },
  },
]
