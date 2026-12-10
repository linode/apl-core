import { AppsV1Api, CoreV1Api } from '@kubernetes/client-node'
import { restartGrafanaOnOwnDexClient } from './restart-grafana-oidc'

const b64 = (s: string) => Buffer.from(s).toString('base64')
const deployment = (name: string, secretName: string) => ({
  metadata: { name },
  spec: {
    template: {
      spec: {
        containers: [
          { name: 'sidecar' },
          {
            name: 'grafana',
            env: [{ name: 'GF_AUTH_GENERIC_OAUTH_CLIENT_ID', valueFrom: { secretKeyRef: { name: secretName } } }],
          },
        ],
      },
    },
  },
})

describe('restartGrafanaOnOwnDexClient', () => {
  const appsApi = {
    listNamespacedDeployment: jest.fn(),
    patchNamespacedDeployment: jest.fn(),
  } as unknown as jest.Mocked<AppsV1Api>
  const coreApi = { readNamespacedSecret: jest.fn() } as unknown as jest.Mocked<CoreV1Api>
  const deps = (clients: Record<string, string>) => ({
    hfValues: jest.fn().mockResolvedValue({ _derived: { oidcGrafanaClients: clients } }),
    sleep: jest.fn().mockResolvedValue(undefined),
    attempts: 3,
    intervalMs: 0,
  })

  beforeEach(() => jest.clearAllMocks())

  it('skips when there are no Grafana Dex clients', async () => {
    await restartGrafanaOnOwnDexClient(appsApi, coreApi, deps({}))

    expect(appsApi.listNamespacedDeployment).not.toHaveBeenCalled()
  })

  it('waits for the secret to hold its own client and then restarts the deployment', async () => {
    appsApi.listNamespacedDeployment.mockResolvedValue({
      items: [deployment('po-grafana', 'grafana-oidc-secret')],
    } as any)
    coreApi.readNamespacedSecret
      .mockResolvedValueOnce({ data: { client_id: b64('otomi') } } as any)
      .mockResolvedValueOnce({ data: { client_id: b64('grafana') } } as any)

    await restartGrafanaOnOwnDexClient(appsApi, coreApi, deps({ grafana: 'grafana.example.com' }))

    expect(coreApi.readNamespacedSecret).toHaveBeenCalledWith({ name: 'grafana-oidc-secret', namespace: 'grafana' })
    expect(appsApi.patchNamespacedDeployment).toHaveBeenCalledTimes(1)
    expect(appsApi.patchNamespacedDeployment.mock.calls[0][0]).toMatchObject({
      name: 'po-grafana',
      namespace: 'grafana',
    })
  })

  it('does not restart when the secret never gets its own client', async () => {
    appsApi.listNamespacedDeployment.mockResolvedValue({
      items: [deployment('demo-po-grafana', 'team-demo-grafana-oidc')],
    } as any)
    coreApi.readNamespacedSecret.mockResolvedValue({ data: { client_id: b64('otomi') } } as any)

    await restartGrafanaOnOwnDexClient(appsApi, coreApi, deps({ 'grafana-demo': 'grafana-demo.example.com' }))

    expect(coreApi.readNamespacedSecret).toHaveBeenCalledTimes(3)
    expect(appsApi.patchNamespacedDeployment).not.toHaveBeenCalled()
  })

  it('ignores deployments without a Grafana OIDC secret', async () => {
    appsApi.listNamespacedDeployment.mockResolvedValue({ items: [{ metadata: { name: 'other' }, spec: {} }] } as any)

    await restartGrafanaOnOwnDexClient(appsApi, coreApi, deps({ grafana: 'grafana.example.com' }))

    expect(coreApi.readNamespacedSecret).not.toHaveBeenCalled()
    expect(appsApi.patchNamespacedDeployment).not.toHaveBeenCalled()
  })
})
