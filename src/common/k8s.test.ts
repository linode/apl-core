import {
  ApiException,
  AppsV1Api,
  CoreV1Api,
  CustomObjectsApi,
  DiscoveryV1Api,
  Exec,
  KubeConfig,
  PatchStrategy,
  setHeaderOptions,
  V1Deployment,
  V1Pod,
  V1PodList,
  V1ResourceRequirements,
  V1StatefulSet,
  V1Status,
  VersionApi,
  VersionInfo,
} from '@kubernetes/client-node'
import { X509Certificate } from 'crypto'
import { ARGOCD_APP_PARAMS } from './constants'
import { terminal } from './debug'
import { env } from './envalid'
import * as k8s from './k8s'
import {
  appRevisionMatches,
  argoCdHasUnrecoverableErrors,
  deleteStatefulSetPods,
  ensureApiServerEndpoint,
  getSealedSecretsPEM,
  patchArgoCdApp,
  patchContainerResourcesOfSts,
  patchStatefulSetResources,
  resolveApiServerEndpoint,
} from './k8s'

const ARGOCD_BASE_MANIFEST = {
  apiVersion: 'argoproj.io/v1alpha1',
  kind: 'Application',
  metadata: {
    name: '',
    namespace: '',
  },
  spec: {},
}

class MockApiException<T> extends ApiException<T> {
  code: number
  body: T
  headers: {
    [key: string]: string
  }

  constructor(
    code: number,
    message: string,
    body: T,
    headers: {
      [key: string]: string
    },
  ) {
    super(code, message, body, headers)
    this.code = code
    this.body = body
    this.headers = headers
    this.name = 'ApiException'
  }
}

jest.mock('@kubernetes/client-node')
jest.mock('async-retry')
jest.mock('./envalid')
jest.mock('crypto', () => ({
  ...jest.requireActual('crypto'),
  X509Certificate: jest.fn(),
}))

const mockEnv = {
  RETRIES: 3,
  RANDOM: true,
  MIN_TIMEOUT: 1000,
  FACTOR: 2,
}
;(env as any).RETRIES = mockEnv.RETRIES
;(env as any).RANDOM = mockEnv.RANDOM
;(env as any).MIN_TIMEOUT = mockEnv.MIN_TIMEOUT
;(env as any).FACTOR = mockEnv.FACTOR

describe('k8s.version', () => {
  const mockKubeConfig = jest.mocked(new KubeConfig())
  const mockVersionApi = jest.mocked(new VersionApi({} as any))

  beforeAll(() => {
    jest.spyOn(k8s.k8s, 'kc').mockReturnValue(mockKubeConfig)
    mockKubeConfig.makeApiClient.mockReturnValue(mockVersionApi)
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  afterAll(() => {
    jest.restoreAllMocks()
  })

  it('should create and reuse the version client using the configured kubeconfig', () => {
    expect(k8s.k8s.version()).toBe(mockVersionApi)
    expect(k8s.k8s.version()).toBe(mockVersionApi)
    expect(k8s.k8s.kc).toHaveBeenCalledTimes(1)
    expect(mockKubeConfig.makeApiClient).toHaveBeenCalledTimes(1)
    expect(mockKubeConfig.makeApiClient).toHaveBeenCalledWith(VersionApi)
  })

  it('should expose server version information returned directly by getCode', async () => {
    const versionInfo: VersionInfo = {
      major: '1',
      minor: '34',
      gitVersion: 'v1.34.1',
      gitCommit: 'test-commit',
      gitTreeState: 'clean',
      buildDate: '2025-09-01T00:00:00Z',
      goVersion: 'go1.24.0',
      compiler: 'gc',
      platform: 'linux/amd64',
    }
    mockVersionApi.getCode.mockResolvedValue(versionInfo)

    const result = await k8s.k8s.version().getCode()

    expect(result).toEqual(versionInfo)
    expect(result.gitVersion).toBe('v1.34.1')
    expect(mockVersionApi.getCode).toHaveBeenCalledWith()
  })

  it('should propagate errors from the version API', async () => {
    const error = new Error('Unable to fetch Kubernetes version')
    mockVersionApi.getCode.mockRejectedValue(error)

    await expect(k8s.k8s.version().getCode()).rejects.toBe(error)
  })
})

describe('createGenericSecret', () => {
  const mockCoreV1Api = new CoreV1Api({} as any) as jest.Mocked<CoreV1Api>

  afterEach(() => {
    jest.clearAllMocks()
  })

  it('should create a secret with base64-encoded data', async () => {
    const name = 'test-secret'
    const namespace = 'default'
    const secretData = {
      username: 'admin',
      password: 'password123',
    }
    const encodedData = {
      username: 'YWRtaW4=', // base64 of 'admin'
      password: 'cGFzc3dvcmQxMjM=', // base64 of 'password123'
    }

    const mockResponse = { metadata: { name, namespace }, data: encodedData } as any
    mockCoreV1Api.createNamespacedSecret.mockResolvedValue(mockResponse)
    const result = await k8s.createUpdateGenericSecret(mockCoreV1Api, name, namespace, secretData)

    expect(mockCoreV1Api.createNamespacedSecret).toHaveBeenCalledWith({
      body: {
        data: { password: 'cGFzc3dvcmQxMjM=', username: 'YWRtaW4=' },
        metadata: { name: 'test-secret', namespace: 'default' },
        type: 'Opaque',
        immutable: false,
      },
      namespace: 'default',
    })

    expect(result).toEqual(mockResponse)
  })

  it('should patch instead if the secret exists', async () => {
    const name = 'test-secret'
    const namespace = 'default'
    const secretData = {
      username: 'admin',
      password: 'password123',
    }
    const encodedData = {
      username: 'YWRtaW4=', // base64 of 'admin'
      password: 'cGFzc3dvcmQxMjM=', // base64 of 'password123'
    }

    const mockError = new MockApiException(409, 'Conflict', {}, {})
    mockCoreV1Api.createNamespacedSecret.mockRejectedValue(mockError)
    const mockResponse = { metadata: { name, namespace }, data: encodedData }
    mockCoreV1Api.patchNamespacedSecret.mockResolvedValue(mockResponse)
    const result = await k8s.createUpdateGenericSecret(mockCoreV1Api, name, namespace, secretData)

    expect(mockCoreV1Api.createNamespacedSecret).toHaveBeenCalledWith({
      body: {
        data: { password: 'cGFzc3dvcmQxMjM=', username: 'YWRtaW4=' },
        metadata: { name: 'test-secret', namespace: 'default' },
        type: 'Opaque',
        immutable: false,
      },
      namespace: 'default',
    })
    expect(mockCoreV1Api.patchNamespacedSecret).toHaveBeenCalledWith(
      {
        body: {
          data: { password: 'cGFzc3dvcmQxMjM=', username: 'YWRtaW4=' },
          metadata: { name: 'test-secret', namespace: 'default' },
          type: 'Opaque',
          immutable: false,
        },
        name: 'test-secret',
        namespace: 'default',
      },
      undefined,
    )

    expect(result).toEqual(mockResponse)
  })

  it('should throw an error if the secret creation fails', async () => {
    const name = 'test-secret'
    const namespace = 'default'
    const secretData = {
      username: 'admin',
      password: 'password123',
    }

    const errorMessage = 'Failed to create secret'
    mockCoreV1Api.createNamespacedSecret.mockRejectedValue(new Error(errorMessage))

    await expect(k8s.createUpdateGenericSecret(mockCoreV1Api, name, namespace, secretData)).rejects.toThrow(
      errorMessage,
    )
  })
})

describe('StatefulSet tests', () => {
  const mockAppsApi = new AppsV1Api({} as any) as jest.Mocked<AppsV1Api>
  const mockCoreApi = new CoreV1Api({} as any) as jest.Mocked<CoreV1Api>
  const mockDebugger = terminal(`k8s:tests:`)
  jest.spyOn(mockDebugger, 'error')

  afterEach(() => {
    jest.clearAllMocks()
  })

  describe('getPodsOfDeployment', () => {
    it('should return pods matching the Deployment label selector', async () => {
      const mockDeployment = {
        spec: {
          selector: {
            matchLabels: { app: 'my-app' },
          },
        },
      }

      const mockPodList: V1PodList = {
        items: [{ metadata: { name: 'pod-1' } }, { metadata: { name: 'pod-2' } }],
      } as V1PodList

      mockAppsApi.readNamespacedDeployment.mockResolvedValue(mockDeployment as any)
      mockCoreApi.listNamespacedPod.mockResolvedValue(mockPodList as any)

      const pods = await k8s.getPodsOfDeployment(mockAppsApi, mockCoreApi, 'my-deploy', 'my-namespace')
      expect(mockAppsApi.readNamespacedDeployment).toHaveBeenCalledWith({
        name: 'my-deploy',
        namespace: 'my-namespace',
      })
      expect(mockCoreApi.listNamespacedPod).toHaveBeenCalledWith({
        labelSelector: 'app=my-app',
        namespace: 'my-namespace',
      })
      expect(pods).toEqual(mockPodList)
    })

    it('should throw an error if matchLabels is missing', async () => {
      const mockDeployment: V1Deployment = {} as V1Deployment
      mockAppsApi.readNamespacedDeployment.mockResolvedValue(mockDeployment as any)

      await expect(k8s.getPodsOfDeployment(mockAppsApi, mockCoreApi, 'my-deploy', 'my-namespace')).rejects.toThrow(
        'Deployment my-deploy does not have matchLabels',
      )
    })
  })

  describe('getPodsOfStatefulSet', () => {
    it('should return pods matching the StatefulSet label selector', async () => {
      const mockStatefulSet = {
        spec: {
          selector: {
            matchLabels: { app: 'my-app' },
          },
        },
      }

      const mockPodList: V1PodList = {
        items: [{ metadata: { name: 'pod-1' } }, { metadata: { name: 'pod-2' } }],
      } as V1PodList

      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)
      mockCoreApi.listNamespacedPod.mockResolvedValue(mockPodList as any)

      const pods = await k8s.getPodsOfStatefulSet(mockAppsApi, 'my-sts', 'my-namespace', mockCoreApi)
      expect(mockAppsApi.readNamespacedStatefulSet).toHaveBeenCalledWith({ name: 'my-sts', namespace: 'my-namespace' })
      expect(mockCoreApi.listNamespacedPod).toHaveBeenCalledWith({
        labelSelector: 'app=my-app',
        namespace: 'my-namespace',
      })
      expect(pods).toEqual(mockPodList)
    })

    it('should throw an error if matchLabels is missing', async () => {
      const mockStatefulSet: V1StatefulSet = {} as V1StatefulSet
      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)

      await expect(k8s.getPodsOfStatefulSet(mockAppsApi, 'my-sts', 'my-namespace', mockCoreApi)).rejects.toThrow(
        'StatefulSet my-sts does not have matchLabels',
      )
    })
  })

  describe('patchContainerResourcesOfSts', () => {
    const mockPodList: V1PodList = {
      items: [
        {
          metadata: { name: 'pod-1' },
          spec: {
            containers: [
              {
                name: 'controller',
                resources: {
                  requests: { cpu: '100m', memory: '256Mi' },
                  limits: { cpu: '200m', memory: '512Mi' },
                },
              },
            ],
          },
        } as V1Pod,
      ],
    }
    const mockStatefulSet = {
      spec: {
        selector: {
          matchLabels: { app: 'my-app' },
        },
      },
    }
    const desiredResources: V1ResourceRequirements = {
      requests: { cpu: '500m', memory: '1Gi' },
      limits: { cpu: '1', memory: '2Gi' },
    }

    beforeEach(() => {
      jest.clearAllMocks()
    })

    it('should patch the StatefulSet and restart pods if resources do not match', async () => {
      mockCoreApi.listNamespacedPod.mockResolvedValue(mockPodList as any)
      mockCoreApi.deleteNamespacedPod.mockResolvedValue(mockPodList as any)
      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)
      mockAppsApi.patchNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)

      const debug = jest.spyOn(mockDebugger, 'info')
      jest.isMockFunction(patchStatefulSetResources)
      jest.isMockFunction(deleteStatefulSetPods)
      await expect(
        k8s.patchContainerResourcesOfSts(
          'argocd-application-controller',
          'argocd',
          'controller',
          desiredResources,
          mockAppsApi,
          mockCoreApi,
          mockDebugger,
        ),
      ).resolves.not.toThrow()

      expect(debug).toHaveBeenNthCalledWith(
        1,
        'sts/argocd-application-controller has been patched with resources: {"requests":{"cpu":"500m","memory":"1Gi"},"limits":{"cpu":"1","memory":"2Gi"}}',
      )
      expect(debug).toHaveBeenNthCalledWith(2, 'sts/argocd-application-controller pods restarted')
    })

    it('should log an error if no pods are found', async () => {
      mockCoreApi.listNamespacedPod.mockResolvedValue({ items: [] } as any)
      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)

      const debugInfo = jest.spyOn(mockDebugger, 'info')
      const debugError = jest.spyOn(mockDebugger, 'error')

      await patchContainerResourcesOfSts(
        'argocd-application-controller',
        'argocd',
        'controller',
        desiredResources,
        mockAppsApi,
        mockCoreApi,
        mockDebugger,
      )
      expect(debugInfo).not.toHaveBeenCalled()
      expect(debugError).toHaveBeenCalledTimes(2)
    })

    it('should not patch resources if they already match', async () => {
      const matchingPodList: V1PodList = {
        items: [
          {
            metadata: { name: 'pod-1' },
            spec: {
              containers: [
                {
                  name: 'controller',
                  resources: desiredResources,
                },
              ],
            },
          } as V1Pod,
        ],
      }
      mockCoreApi.listNamespacedPod.mockResolvedValue(matchingPodList as any)
      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)
      const debug = jest.spyOn(mockDebugger, 'info')

      await patchContainerResourcesOfSts(
        'argocd-application-controller',
        'argocd',
        'controller',
        desiredResources,
        mockAppsApi,
        mockCoreApi,
        mockDebugger,
      )

      expect(debug).toHaveBeenCalledTimes(1)
    })

    it('should log an error if an exception occurs', async () => {
      const error = new Error('API error')
      mockAppsApi.readNamespacedStatefulSet.mockRejectedValue(error)
      const debugInfo = jest.spyOn(mockDebugger, 'info')
      const debugError = jest.spyOn(mockDebugger, 'error')

      await patchContainerResourcesOfSts(
        'argocd-application-controller',
        'argocd',
        'controller',
        desiredResources,
        mockAppsApi,
        mockCoreApi,
        mockDebugger,
      )

      expect(debugInfo).not.toHaveBeenCalled()
      expect(debugError).toHaveBeenCalledWith('Error patching StatefulSet argocd-application-controller:', error)
    })
  })

  describe('patchStatefulSetResources', () => {
    it('should patch StatefulSet resources', async () => {
      const resources: V1ResourceRequirements = {
        requests: {
          cpu: '200m',
          memory: '600Mi',
        },
        limits: {
          cpu: '2',
          memory: '4Gi',
        },
      }
      await k8s.patchStatefulSetResources(
        'my-sts',
        'my-container',
        'my-namespace',
        resources,
        mockAppsApi,
        mockDebugger,
      )

      expect(mockAppsApi.patchNamespacedStatefulSet).toHaveBeenCalledWith(
        {
          body: {
            spec: {
              template: {
                spec: {
                  containers: [
                    {
                      name: 'my-container',
                      resources: { limits: { cpu: '2', memory: '4Gi' }, requests: { cpu: '200m', memory: '600Mi' } },
                    },
                  ],
                },
              },
            },
          },
          name: 'my-sts',
          namespace: 'my-namespace',
        },
        setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch),
      )
    })

    it('should log an error if patch fails', async () => {
      const error = new Error('Patch failed')
      mockAppsApi.patchNamespacedStatefulSet.mockRejectedValue(error)
      await k8s.patchStatefulSetResources('my-sts', 'my-container', 'my-namespace', {}, mockAppsApi, mockDebugger)

      const debug = jest.spyOn(mockDebugger, 'error')
      expect(debug).toHaveBeenCalledWith('Failed to patch StatefulSet my-sts:', error)
    })
  })

  describe('deleteStatefulSetPods', () => {
    it('should delete all pods of a StatefulSet', async () => {
      const mockPodList: V1PodList = {
        items: [{ metadata: { name: 'pod-1' } }, { metadata: { name: 'pod-2' } }],
      } as V1PodList

      const mockStatefulSet = {
        spec: {
          selector: {
            matchLabels: { app: 'my-app' },
          },
        },
      }

      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)
      mockCoreApi.listNamespacedPod.mockResolvedValue(mockPodList as any)

      await k8s.deleteStatefulSetPods('my-sts', 'my-namespace', mockAppsApi, mockCoreApi, mockDebugger)

      expect(mockCoreApi.deleteNamespacedPod).toHaveBeenCalledWith({ name: 'pod-1', namespace: 'my-namespace' })
      expect(mockCoreApi.deleteNamespacedPod).toHaveBeenCalledWith({ name: 'pod-2', namespace: 'my-namespace' })
    })

    it('should log an error if no pods are found', async () => {
      const mockPodList: V1PodList = { items: [] } as V1PodList
      const mockStatefulSet = {
        spec: {
          selector: {
            matchLabels: { app: 'my-app' },
          },
        },
      }

      mockAppsApi.readNamespacedStatefulSet.mockResolvedValue(mockStatefulSet as any)
      mockCoreApi.listNamespacedPod.mockResolvedValue(mockPodList as any)

      await k8s.deleteStatefulSetPods('my-sts', 'my-namespace', mockAppsApi, mockCoreApi, mockDebugger)
      const debug = jest.spyOn(mockDebugger, 'error')
      expect(debug).toHaveBeenNthCalledWith(1, 'No pods found for StatefulSet my-sts')
      expect(debug).toHaveBeenNthCalledWith(
        2,
        'Failed to delete pods for StatefulSet my-sts:',
        new Error(`No pods found for StatefulSet my-sts`),
      )
    })
  })
})

describe('argoCdHasUnrecoverableErrors', () => {
  const NIL_POINTER_MSG = 'runtime error: invalid memory address or nil pointer dereference'

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should return the application name when it has the specific Failed phase and message', () => {
    const applications = [
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app-2', namespace: 'argocd' },
        status: { operationState: { phase: 'Succeeded', message: '' } },
      },
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app-2', namespace: 'argocd' },
        status: { operationState: { phase: 'Failed', message: '' } },
      },
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app', namespace: 'argocd' },
        status: { operationState: { phase: 'Failed', message: NIL_POINTER_MSG } },
      },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBe('my-app')
  })

  it('should return the application name when it has the specific Error phase and message', () => {
    const applications = [
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app', namespace: 'argocd' },
        status: { operationState: { phase: 'Error', message: NIL_POINTER_MSG } },
      },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBe('my-app')
  })

  it('should return "unknown" when the failing application has no metadata name', () => {
    const applications = [
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app-2', namespace: 'argocd' },
        status: { operationState: { phase: 'Succeeded', message: '' } },
      },
      {
        ...ARGOCD_BASE_MANIFEST,
        status: { operationState: { phase: 'Failed', message: NIL_POINTER_MSG } },
      },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBe('unknown')
  })

  it('should return undefined when no application matches the specific failure message', () => {
    const applications = [
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app', namespace: 'argocd' },
        status: { operationState: { phase: 'Failed', message: 'some other error' } },
      },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBeUndefined()
  })

  it('should return undefined when phase is not Failed even if message matches', () => {
    const applications = [
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'my-app', namespace: 'argocd' },
        status: { operationState: { phase: 'Succeeded', message: NIL_POINTER_MSG } },
      },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBeUndefined()
  })

  it('should return the first matching application name when multiple apps have the error', () => {
    const applications = [
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'app-1', namespace: 'argocd' },
        status: { operationState: { phase: 'Failed', message: NIL_POINTER_MSG } },
      },
      {
        ...ARGOCD_BASE_MANIFEST,
        metadata: { name: 'app-2', namespace: 'argocd' },
        status: { operationState: { phase: 'Failed', message: NIL_POINTER_MSG } },
      },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBe('app-1')
  })

  it('should return undefined for an empty applications array', () => {
    expect(argoCdHasUnrecoverableErrors([])).toBeUndefined()
  })

  it('should return undefined when applications have no operationState', () => {
    const applications = [
      { metadata: { name: 'my-app', namespace: 'argocd' }, status: {} },
      { metadata: { name: 'other-app', namespace: 'argocd' } },
    ]

    expect(argoCdHasUnrecoverableErrors(applications)).toBeUndefined()
  })
})

describe('appRevisionMatches', () => {
  const mockCustomApi = new CustomObjectsApi({} as any) as jest.Mocked<CustomObjectsApi>

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should return true if the current revision equals the expected one', async () => {
    const mockApplication = {
      spec: {
        source: {
          targetRevision: '1',
        },
      },
      status: {
        sync: {
          status: 'Synced',
        },
      },
    }
    mockCustomApi.getNamespacedCustomObject.mockResolvedValue(mockApplication as any)

    const result = await appRevisionMatches('app-name', '1', mockCustomApi)

    expect(result).toBe(true)
    expect(mockCustomApi.getNamespacedCustomObject).toHaveBeenCalledWith({
      ...ARGOCD_APP_PARAMS,
      name: 'app-name',
    })
  })

  it('should return false if the current revision does not equal the expected one', async () => {
    const mockApplication = {
      spec: {
        source: {
          targetRevision: '1',
        },
      },
      status: {
        sync: {
          status: 'Synced',
        },
      },
    }
    mockCustomApi.getNamespacedCustomObject.mockResolvedValue(mockApplication as any)

    const result = await appRevisionMatches('app-name', '2', mockCustomApi)

    expect(result).toBe(false)
    expect(mockCustomApi.getNamespacedCustomObject).toHaveBeenCalledWith({
      ...ARGOCD_APP_PARAMS,
      name: 'app-name',
    })
  })
})

describe('patchArgoCdApp', () => {
  const mockCustomApi = new CustomObjectsApi({} as any) as jest.Mocked<CustomObjectsApi>

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should call patch endpoint with parameters', async () => {
    await patchArgoCdApp('app-name', '2', 'test-values', mockCustomApi)

    expect(mockCustomApi.patchNamespacedCustomObject).toHaveBeenCalledWith({
      ...ARGOCD_APP_PARAMS,
      name: 'app-name',
      body: [
        { op: 'replace', path: '/spec/source/targetRevision', value: '2' },
        { op: 'replace', path: '/spec/source/helm/values', value: 'test-values' },
      ],
    })
  })
})

describe('helm operations in progress check', () => {
  it('should get pending helm releases', async () => {
    const mockCoreApi = new CoreV1Api({} as any) as jest.Mocked<CoreV1Api>
    mockCoreApi.listSecretForAllNamespaces.mockResolvedValue({
      items: [
        {
          metadata: {
            name: 'sh.helm.release.v1.release-1.v2',
            namespace: 'ns-1',
            labels: { status: 'pending-upgrade', name: 'test-label', app_version: '', modifiedAt: '' },
            creationTimestamp: '',
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.release-2.v1',
            namespace: 'ns-2',
            labels: { status: 'deployed', name: 'test-label', app_version: '', modifiedAt: '' },
            creationTimestamp: '',
          },
        },
      ],
    } as any)
    jest.spyOn(k8s.k8s, 'core').mockReturnValue(mockCoreApi)

    const pendingReleases = await k8s.getPendingHelmReleases()
    expect(pendingReleases).toEqual([
      {
        name: 'release-1',
        namespace: 'ns-1',
        revision: 2,
        status: 'pending-upgrade',
        labelName: 'test-label',
        app_version: '',
        first_deployed: '',
        last_deployed: '',
      },
    ])
  })

  it('should delete secrets for helm releases', async () => {
    const mockDeleteSecretForHelmRelease = jest.spyOn(k8s, 'deleteSecretForHelmRelease').mockResolvedValue()
    await k8s.deleteSecretForHelmRelease('release-1', 'ns-1')
    expect(mockDeleteSecretForHelmRelease).toHaveBeenCalledWith('release-1', 'ns-1')
  })

  it('should delete secrets for pending releases', async () => {
    const mockCoreApi = new CoreV1Api({} as any) as jest.Mocked<CoreV1Api>
    mockCoreApi.listSecretForAllNamespaces.mockResolvedValue({
      items: [
        {
          metadata: {
            name: 'sh.helm.release.v1.release-1.v2',
            namespace: 'ns-1',
            labels: { status: 'pending-upgrade', name: 'test-label', app_version: '' },
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.release-2.v1',
            namespace: 'ns-2',
            labels: { status: 'pending-install', name: 'test-label', app_version: '' },
          },
        },
      ],
    } as any)
    mockCoreApi.deleteNamespacedSecret.mockResolvedValue({} as any)
    jest.spyOn(k8s.k8s, 'core').mockReturnValue(mockCoreApi)

    await k8s.deletePendingHelmReleases()
    expect(mockCoreApi.deleteNamespacedSecret).toHaveBeenCalledWith({
      name: 'sh.helm.release.v1.release-1.v2',
      namespace: 'ns-1',
    })
    expect(mockCoreApi.deleteNamespacedSecret).toHaveBeenCalledWith({
      name: 'sh.helm.release.v1.release-2.v1',
      namespace: 'ns-2',
    })
  })

  it('should delete existing revision secrets only for releases stuck in uninstalling state', async () => {
    const mockCoreApi = new CoreV1Api({} as any) as jest.Mocked<CoreV1Api>
    mockCoreApi.listSecretForAllNamespaces.mockResolvedValue({
      items: [
        {
          metadata: {
            name: 'sh.helm.release.v1.argocd-artifacts.v1',
            namespace: 'argocd',
            labels: { status: 'uninstalling', name: 'argocd-artifacts', app_version: '' },
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.release-2.v41',
            namespace: 'ns-2',
            labels: { status: 'superseded', name: 'release-2', app_version: '' },
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.release-2.v42',
            namespace: 'ns-2',
            labels: { status: 'uninstalling', name: 'release-2', app_version: '' },
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.release-4.v1',
            namespace: 'ns-4',
            labels: { status: 'uninstalled', name: 'release-4', app_version: '' },
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.apl.v1',
            namespace: 'otomi',
            labels: { status: 'uninstalling', name: 'apl', app_version: '' },
          },
        },
        {
          metadata: {
            name: 'sh.helm.release.v1.release-3.v1',
            namespace: 'ns-3',
            labels: { status: 'failed', name: 'release-3', app_version: '' },
          },
        },
      ],
    } as any)
    mockCoreApi.deleteNamespacedSecret.mockResolvedValue({} as any)
    jest.spyOn(k8s.k8s, 'core').mockReturnValue(mockCoreApi)

    await k8s.deletePendingHelmReleases()
    expect(mockCoreApi.deleteNamespacedSecret).toHaveBeenCalledTimes(3)
    expect(mockCoreApi.deleteNamespacedSecret).toHaveBeenCalledWith({
      name: 'sh.helm.release.v1.argocd-artifacts.v1',
      namespace: 'argocd',
    })
    expect(mockCoreApi.deleteNamespacedSecret).toHaveBeenCalledWith({
      name: 'sh.helm.release.v1.release-2.v41',
      namespace: 'ns-2',
    })
    expect(mockCoreApi.deleteNamespacedSecret).toHaveBeenCalledWith({
      name: 'sh.helm.release.v1.release-2.v42',
      namespace: 'ns-2',
    })
  })
})

describe('restartOtomiApiDeployment', () => {
  let mockAppApi: jest.Mocked<AppsV1Api>

  beforeEach(() => {
    mockAppApi = {
      patchNamespacedDeployment: jest.fn(),
    } as unknown as jest.Mocked<AppsV1Api>

    jest.clearAllMocks()
  })

  it('should successfully restart otomi-api deployment', async () => {
    mockAppApi.patchNamespacedDeployment.mockResolvedValue({} as any)

    await k8s.restartOtomiApiDeployment(mockAppApi)

    expect(mockAppApi.patchNamespacedDeployment).toHaveBeenCalledWith(
      {
        name: 'otomi-api',
        namespace: 'otomi',
        body: {
          spec: {
            template: {
              metadata: {
                annotations: {
                  'kubectl.kubernetes.io/restartedAt': expect.any(String),
                },
              },
            },
          },
        },
      },
      setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch),
    )
  })

  it('should use valid ISO timestamp for restartedAt annotation', async () => {
    mockAppApi.patchNamespacedDeployment.mockResolvedValue({} as any)

    const startTime = new Date()
    await k8s.restartOtomiApiDeployment(mockAppApi)
    const endTime = new Date()

    const call = mockAppApi.patchNamespacedDeployment.mock.calls[0]
    const restartedAt = call[0].body.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']
    const restartedAtTime = new Date(restartedAt)

    expect(restartedAtTime).toBeInstanceOf(Date)
    expect(restartedAtTime.getTime()).toBeGreaterThanOrEqual(startTime.getTime())
    expect(restartedAtTime.getTime()).toBeLessThanOrEqual(endTime.getTime())
  })

  it('should throw error when API call fails', async () => {
    const apiError = new Error('Deployment not found')
    mockAppApi.patchNamespacedDeployment.mockRejectedValue(apiError)

    await expect(k8s.restartOtomiApiDeployment(mockAppApi)).rejects.toThrow('Deployment not found')

    expect(mockAppApi.patchNamespacedDeployment).toHaveBeenCalledTimes(1)
  })

  it('should use correct deployment name and namespace', async () => {
    mockAppApi.patchNamespacedDeployment.mockResolvedValue({} as any)

    await k8s.restartOtomiApiDeployment(mockAppApi)

    const call = mockAppApi.patchNamespacedDeployment.mock.calls[0]
    expect(call[0].name).toBe('otomi-api')
    expect(call[0].namespace).toBe('otomi')
  })

  it('should use strategic merge patch headers', async () => {
    mockAppApi.patchNamespacedDeployment.mockResolvedValue({} as any)

    await k8s.restartOtomiApiDeployment(mockAppApi)

    const call = mockAppApi.patchNamespacedDeployment.mock.calls[0]
    expect(call[1]).toEqual(setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch))
  })
})

describe('exec utility test', () => {
  let mockKubeConfig: jest.Mocked<KubeConfig>
  let mockExec: jest.Mocked<Exec>
  let mockWebsocket: jest.Mocked<WebSocket>

  beforeEach(() => {
    jest.clearAllMocks()
    mockKubeConfig = new KubeConfig() as jest.Mocked<KubeConfig>
    mockKubeConfig.loadFromDefault = jest.fn()
    k8s.k8s.kc = jest.fn().mockResolvedValue(mockKubeConfig)
    mockExec = jest.mocked(new Exec(mockKubeConfig), { shallow: true }) as jest.Mocked<Exec>
    mockWebsocket = {
      once: jest.fn().mockImplementation((event, callback) => {
        if (event === 'close') callback()
      }),
    } as unknown as jest.Mocked<WebSocket>
    mockExec.exec.mockResolvedValue(mockWebsocket)
    ;(Exec as jest.Mock).mockImplementation(() => mockExec)
  })

  it('should call command with parameters', async () => {
    await k8s.exec('default', 'test-pod-1', 'container-1', ['cmd-1', 'arg-1'])

    expect(mockExec.exec).toHaveBeenCalledWith(
      'default',
      'test-pod-1',
      'container-1',
      ['cmd-1', 'arg-1'],
      expect.any(Object),
      expect.any(Object),
      null,
      false,
      expect.any(Function),
    )
  })

  it('should capture stdout from command execution', async () => {
    const expectedOutput1 = 'row1\nrow2\nrow3\n'
    const expectedOutput2 = 'row4\nrow5\nrow6\n'

    mockExec.exec = jest
      .fn()
      .mockImplementation(
        async (namespace: string, podName: string, containerName: string, command: string[], stdout: any) => {
          stdout.write(Buffer.from(expectedOutput1))
          stdout.write(Buffer.from(expectedOutput2))
          return mockWebsocket
        },
      )

    const result = await k8s.exec('default', 'test-pod-1', 'container-1', ['cmd-1', 'arg-1'])

    expect(result.stdout).toBe(expectedOutput1 + expectedOutput2)
    expect(result.exitCode).toBe(0)
  })

  it('should capture stderr from command execution', async () => {
    const expectedError = 'ERROR: relation does not exist\n'

    mockExec.exec = jest
      .fn()
      .mockImplementation(
        async (
          namespace: string,
          podName: string,
          containerName: string,
          command: string[],
          stdout: any,
          stderr: any,
        ) => {
          stderr.write(Buffer.from(expectedError))
          return mockWebsocket
        },
      )

    const result = await k8s.exec('default', 'test-pod-1', 'container-1', ['cmd-1', 'arg-1'])

    expect(result.stderr).toBe(expectedError)
  })

  it('should propagate execution failures', async () => {
    mockExec.exec = jest.fn().mockRejectedValue(new Error('Connection refused'))

    await expect(k8s.exec('default', 'test-pod-1', 'container-1', ['cmd-1', 'arg-1'])).rejects.toThrow(
      'Connection refused',
    )
  })

  it('should handle status callback with failure', async () => {
    mockExec.exec = jest
      .fn()
      .mockImplementation(
        async (
          namespace: string,
          podName: string,
          containerName: string,
          command: string[],
          stdout: any,
          stderr: any,
          stdin: any,
          tty: boolean,
          statusCallback: any,
        ) => {
          const failureStatus: V1Status = {
            status: 'Failure',
            details: {
              causes: [{ reason: 'ExitCode', message: '255' }],
            },
            message: 'Command failed',
          }
          statusCallback(failureStatus)
          return mockWebsocket
        },
      )

    const result = await k8s.exec('default', 'test-pod-1', 'container-1', ['cmd-1', 'arg-1'])

    expect(result.exitCode).toBe(255)
  })
})

describe('getSealedSecretsPEM', () => {
  const MockX509Certificate = X509Certificate as jest.MockedClass<typeof X509Certificate>
  const mockPem = '-----BEGIN PUBLIC KEY-----\nMOCK\n-----END PUBLIC KEY-----'

  const makeSecret = (name: string, timestamp: string, tlsCrt?: string) => ({
    metadata: { name, creationTimestamp: new Date(timestamp) },
    data: tlsCrt !== undefined ? { 'tls.crt': Buffer.from(tlsCrt).toString('base64') } : {},
  })

  let mockCoreApi: { listNamespacedSecret: jest.Mock }

  beforeEach(() => {
    jest.clearAllMocks()
    mockCoreApi = { listNamespacedSecret: jest.fn() }
    jest.spyOn(k8s.k8s, 'core').mockReturnValue(mockCoreApi as any)

    MockX509Certificate.mockImplementation(
      () =>
        ({
          publicKey: {
            export: jest.fn().mockReturnValue(mockPem),
          },
        }) as any,
    )
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should return PEM from the newest sealed secret', async () => {
    mockCoreApi.listNamespacedSecret.mockResolvedValue({
      items: [
        makeSecret('key-old', '2024-01-01T00:00:00Z', 'old-cert'),
        makeSecret('key-new', '2024-06-01T00:00:00Z', 'new-cert'),
      ],
    })

    const result = await getSealedSecretsPEM()
    expect(result).toBe(mockPem)
    expect(MockX509Certificate).toHaveBeenCalledWith('new-cert')
  })

  it('should throw when no sealed secret keys are found', async () => {
    mockCoreApi.listNamespacedSecret.mockResolvedValue({ items: [] })

    await expect(getSealedSecretsPEM()).rejects.toThrow('No sealed secrets keys found')
  })

  it('should throw when tls.crt is missing from the secret data', async () => {
    mockCoreApi.listNamespacedSecret.mockResolvedValue({
      items: [makeSecret('key-no-cert', '2024-01-01T00:00:00Z')],
    })

    await expect(getSealedSecretsPEM()).rejects.toThrow('Sealed secrets certificate not found')
  })

  it('should work correctly with a single secret item', async () => {
    mockCoreApi.listNamespacedSecret.mockResolvedValue({
      items: [makeSecret('key-single', '2024-03-15T00:00:00Z', 'single-cert')],
    })

    const result = await getSealedSecretsPEM()
    expect(result).toBe(mockPem)
    expect(MockX509Certificate).toHaveBeenCalledWith('single-cert')
  })
})

describe('resolveApiServerEndpoint', () => {
  const makeDiscovery = (items: Record<string, any>[]) => ({
    listNamespacedEndpointSlice: jest.fn().mockResolvedValue({ items }),
  })

  it('returns the ip and port from the kubernetes EndpointSlice', async () => {
    const discovery = makeDiscovery([{ endpoints: [{ addresses: ['172.233.54.96'] }], ports: [{ port: 6443 }] }])

    const result = await resolveApiServerEndpoint({ discovery: () => discovery as unknown as DiscoveryV1Api })

    expect(result).toEqual({ ips: ['172.233.54.96'], port: 6443 })
    expect(discovery.listNamespacedEndpointSlice).toHaveBeenCalledWith({
      namespace: 'default',
      labelSelector: 'kubernetes.io/service-name=kubernetes',
    })
  })

  it('collects a backend from every endpoint across every slice (HA control plane)', async () => {
    const discovery = makeDiscovery([
      {
        endpoints: [{ addresses: ['172.233.54.96'] }, { addresses: ['172.233.54.97'] }],
        ports: [{ port: 6443 }],
      },
      { endpoints: [{ addresses: ['172.233.54.98'] }], ports: [{ port: 6443 }] },
    ])

    const result = await resolveApiServerEndpoint({ discovery: () => discovery as unknown as DiscoveryV1Api })

    expect(result).toEqual({ ips: ['172.233.54.96', '172.233.54.97', '172.233.54.98'], port: 6443 })
  })

  it('excludes endpoints explicitly marked not ready', async () => {
    const discovery = makeDiscovery([
      {
        endpoints: [
          { addresses: ['172.233.54.96'], conditions: { ready: true } },
          { addresses: ['172.233.54.97'], conditions: { ready: false } },
        ],
        ports: [{ port: 6443 }],
      },
    ])

    const result = await resolveApiServerEndpoint({ discovery: () => discovery as unknown as DiscoveryV1Api })

    expect(result).toEqual({ ips: ['172.233.54.96'], port: 6443 })
  })

  it('returns undefined when no EndpointSlice is found', async () => {
    const discovery = makeDiscovery([])

    const result = await resolveApiServerEndpoint({ discovery: () => discovery as unknown as DiscoveryV1Api })

    expect(result).toBeUndefined()
  })

  it('propagates errors from the API call', async () => {
    const discovery = { listNamespacedEndpointSlice: jest.fn().mockRejectedValue(new Error('unreachable')) }

    await expect(resolveApiServerEndpoint({ discovery: () => discovery as unknown as DiscoveryV1Api })).rejects.toThrow(
      'unreachable',
    )
  })
})

describe('ensureApiServerEndpoint', () => {
  const originalNodeEnv = process.env.NODE_ENV
  beforeEach(() => {
    process.env.NODE_ENV = 'production'
  })
  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv
  })

  it('sets cluster.apiServerIps and apiServerPort when resolution succeeds', async () => {
    const values: Record<string, any> = { cluster: {} }
    const deps = {
      resolveApiServerEndpoint: jest.fn().mockResolvedValue({ ips: ['172.233.54.96', '172.233.54.97'], port: 6443 }),
    }

    await ensureApiServerEndpoint(values, deps, terminal('test'))

    expect(values.cluster).toMatchObject({ apiServerIps: ['172.233.54.96', '172.233.54.97'], apiServerPort: 6443 })
  })

  it('does not override apiServerIps and apiServerPort already set', async () => {
    const values: Record<string, any> = { cluster: { apiServerIps: ['1.2.3.4'], apiServerPort: 1234 } }
    const deps = { resolveApiServerEndpoint: jest.fn() }

    await ensureApiServerEndpoint(values, deps, terminal('test'))

    expect(values.cluster).toMatchObject({ apiServerIps: ['1.2.3.4'], apiServerPort: 1234 })
    expect(deps.resolveApiServerEndpoint).not.toHaveBeenCalled()
  })

  it('defaults apiServerPort to 6443 when the user sets only apiServerIps', async () => {
    const values: Record<string, any> = { cluster: { apiServerIps: ['1.2.3.4'] } }
    const deps = { resolveApiServerEndpoint: jest.fn() }

    await ensureApiServerEndpoint(values, deps, terminal('test'))

    expect(values.cluster).toMatchObject({ apiServerIps: ['1.2.3.4'], apiServerPort: 6443 })
    expect(deps.resolveApiServerEndpoint).not.toHaveBeenCalled()
  })

  it('skips resolution when NODE_ENV is test', async () => {
    process.env.NODE_ENV = 'test'
    const values: Record<string, any> = { cluster: {} }
    const deps = { resolveApiServerEndpoint: jest.fn() }

    await ensureApiServerEndpoint(values, deps, terminal('test'))

    expect(values.cluster.apiServerIps).toBeUndefined()
    expect(deps.resolveApiServerEndpoint).not.toHaveBeenCalled()
  })

  it('throws when resolution finds nothing', async () => {
    const values: Record<string, any> = { cluster: {} }
    const deps = { resolveApiServerEndpoint: jest.fn().mockResolvedValue(undefined) }

    await expect(ensureApiServerEndpoint(values, deps, terminal('test'))).rejects.toThrow(
      'Could not resolve kube-apiserver endpoint',
    )
  })

  it('throws when resolution rejects', async () => {
    const values: Record<string, any> = { cluster: {} }
    const deps = { resolveApiServerEndpoint: jest.fn().mockRejectedValue(new Error('unreachable')) }

    await expect(ensureApiServerEndpoint(values, deps, terminal('test'))).rejects.toThrow(
      'Could not resolve kube-apiserver endpoint',
    )
  })
})
