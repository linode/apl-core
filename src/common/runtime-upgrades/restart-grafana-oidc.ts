import { AppsV1Api, CoreV1Api, PatchStrategy, setHeaderOptions, V1Deployment } from '@kubernetes/client-node'
import { terminal } from '../debug'
import { hfValues } from '../hf'
import { getParsedArgs } from '../yargs'

const NAMESPACE = 'grafana'
const CLIENT_ID_ENV = 'GF_AUTH_GENERIC_OAUTH_CLIENT_ID'

export function getOidcSecretName(deployment: V1Deployment): string | undefined {
  for (const container of deployment.spec?.template?.spec?.containers ?? []) {
    const name = container.env?.find((e) => e.name === CLIENT_ID_ENV)?.valueFrom?.secretKeyRef?.name
    if (name) return name
  }
  return undefined
}

export async function restartGrafanaOnOwnDexClient(
  appsApi: AppsV1Api,
  coreApi: CoreV1Api,
  deps = { hfValues, sleep: (ms: number) => new Promise((r) => setTimeout(r, ms)), attempts: 60, intervalMs: 10000 },
): Promise<void> {
  const d = terminal('restartGrafanaOnOwnDexClient')
  const values = (await deps.hfValues()) as Record<string, any>
  const clientIDs = Object.keys(values?._derived?.oidcGrafanaClients ?? {})
  if (clientIDs.length === 0) {
    d.info('No Grafana Dex clients, skipping')
    return
  }

  const readClientID = async (secretName: string): Promise<string | undefined> => {
    const secret = await coreApi.readNamespacedSecret({ name: secretName, namespace: NAMESPACE })
    const value = secret.data?.client_id
    return value ? Buffer.from(value, 'base64').toString() : undefined
  }

  const parsedArgs = getParsedArgs()
  const { items } = await appsApi.listNamespacedDeployment({ namespace: NAMESPACE })
  const restart = async (deployment: V1Deployment): Promise<void> => {
    const name = deployment.metadata!.name!
    const secretName = getOidcSecretName(deployment)
    if (!secretName) return

    let clientID: string | undefined
    for (let i = 0; i < deps.attempts; i++) {
      clientID = await readClientID(secretName).catch(() => undefined)
      if (clientID && clientIDs.includes(clientID)) break
      await deps.sleep(deps.intervalMs)
    }
    if (!clientID || !clientIDs.includes(clientID)) {
      d.warn(
        `Secret ${secretName} does not hold a Grafana Dex client yet. Restart manually: kubectl -n grafana rollout restart deployment ${name}`,
      )
      return
    }

    if (parsedArgs?.dryRun || parsedArgs?.local) {
      d.info(`Dry run mode - would restart deployment ${name}`)
      return
    }
    await appsApi.patchNamespacedDeployment(
      {
        name,
        namespace: NAMESPACE,
        body: {
          spec: {
            template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() } } },
          },
        },
      },
      setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch),
    )
    d.info(`Restarted deployment ${name} to load client ${clientID}`)
  }
  await Promise.all(items.map(restart))
}
