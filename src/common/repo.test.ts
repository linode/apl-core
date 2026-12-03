import {
  FileMap,
  getFileMap,
  getFileMaps,
  getFilePath,
  getJsonPath,
  getResourceFileName,
  getResourceName,
  getTeamNameFromJsonPath,
  loadValues,
  renderManifest,
  saveResourceGroupToFiles,
  sortTeamConfigArraysByName,
  sortUserArraysByName,
  attachGitConfig,
} from 'src/common/repo'
import { set } from 'lodash'
import { writeValuesToFile } from './values'

jest.mock('../common/values', () => ({
  writeValuesToFile: jest.fn(),
}))

jest.mock('../common/git-config', () => ({
  GIT_DEFAULT_CONFIG: jest.requireActual('../common/git-config').GIT_DEFAULT_CONFIG,
  getGitCredentials: jest.fn(),
  getOldGitCredentials: jest.fn(),
}))

jest.mock('../common/k8s', () => ({
  ...jest.requireActual('../common/k8s'),
  resolveApiServerEndpoint: jest.fn(),
}))

describe('getFilePath', () => {
  it('should get path for apps', () => {
    const fileMap: FileMap = {
      kind: 'AplApp',
      envDir: '/tmp/values',
      jsonPathExpression: 'apps.*',
      pathGlob: '/tmp/values/env/apps/*.{yaml,yaml.dec}',
      processAs: 'mapItem',
      resourceGroup: 'platformApps',
      resourceDir: 'apps',
      loadToSpec: true,
    }
    const data = {}
    const jsonPath = ['$', 'apps', 'grafana']
    expect(getFilePath(fileMap, jsonPath, data, '')).toEqual('/tmp/values/env/apps/grafana.yaml')
  })
  it('should get path for teamA', () => {
    const fileMap: FileMap = {
      kind: 'AplTeamNetworkControl',
      envDir: '/tmp/values',
      jsonPathExpression: 'teamConfig.*.netpols[*]',
      pathGlob: `/tmp/values/env/teams/*/netpols/*.yaml`,
      processAs: 'arrayItem',
      resourceGroup: 'team',
      resourceDir: 'netpols',
      loadToSpec: true,
    }
    const data = { id: 'net1' }
    const jsonPath = ['$', 'teamConfig', 'team-a']
    expect(getFilePath(fileMap, jsonPath, data, '')).toEqual('/tmp/values/env/teams/team-a/netpols/net1.yaml')
  })
})

describe('getJsonPath', () => {
  it('should get json path for app', () => {
    const fileMap: FileMap = {
      kind: 'AplApp',
      envDir: '/tmp/values',
      jsonPathExpression: 'apps.*',
      pathGlob: '/tmp/values/env/apps/*.yaml',
      processAs: 'mapItem',
      resourceGroup: 'platformApps',
      resourceDir: 'apps',
      loadToSpec: true,
    }

    expect(getJsonPath(fileMap, '/tmp/values/env/apps/app1.yaml')).toEqual('apps.app1')
  })
  it('should filter out encrypted files', () => {
    const fileMap: FileMap = {
      kind: 'AplTeamNetworkControl',
      envDir: '/tmp/values',
      jsonPathExpression: 'teamConfig.*.netpols[*]',
      pathGlob: `/tmp/values/env/teams/*/netpols/*.yaml`,
      processAs: 'arrayItem',
      resourceGroup: 'team',
      resourceDir: 'netpols',
      loadToSpec: true,
    }

    expect(getJsonPath(fileMap, '/tmp/values/env/teams/team_a/netpols/net1.yaml')).toEqual('teamConfig.team_a.netpols')
  })
})

describe('File map constraints', () => {
  it('should pass constraints', () => {
    const maps = getFileMaps('/tmp')
    maps.forEach((item) => {
      expect(item.jsonPathExpression.startsWith('$.')).toBe(true)
      if (item.processAs === 'arrayItem' || item.kind === 'AplTeamPolicy') {
        expect(item.jsonPathExpression.endsWith('[*]')).toBe(true)
      }
      if (item.processAs === 'mapItem') {
        expect(item.jsonPathExpression.endsWith('[*]') && item.kind !== 'AplTeamPolicy').toBe(false)
      }
      if (item.resourceGroup === 'team') {
        expect(item.jsonPathExpression.startsWith('$.teamConfig.*.')).toBe(true)
        expect(item.pathGlob.startsWith('/tmp/env/teams/*/')).toBe(true)
      }
    })
  })
})

describe('getResourceName', () => {
  let fileMap: FileMap
  beforeEach(() => {
    fileMap = {
      kind: 'AplTeamNetworkControl',
      envDir: '',
      jsonPathExpression: '',
      pathGlob: '',
      processAs: 'arrayItem',
      resourceGroup: 'team',
      resourceDir: '',
      loadToSpec: true,
    }
  })
  it('should return resource name for team arrayItem', () => {
    fileMap.jsonPathExpression = 'teamConfig.*.netpols[*]'
    fileMap.resourceGroup = 'team'
    fileMap.processAs = 'arrayItem'
    const data = { name: 'test' }
    const name = getResourceName(fileMap, ['$', 'teamConfig', 'demo', 'netpols', '[1]'], data)
    expect(name).toBe('test')
  })
  it('should return resource name for team mapItem', () => {
    fileMap.resourceGroup = 'team'
    fileMap.processAs = 'mapItem'
    const data = { name: 'test' }
    const name = getResourceName(fileMap, ['$', 'teamConfig', 'demo', 'netpols', '[1]'], data)
    expect(name).toBe('demo')
  })
  it('should return resource for platform mapItem', () => {
    fileMap.resourceGroup = 'platformSettings'
    fileMap.processAs = 'mapItem'
    const data = {}
    const name = getResourceName(fileMap, ['$', 'dns'], data)
    expect(name).toBe('dns')
  })
  it('should return resource for platform arrayItem', () => {
    fileMap.resourceGroup = 'users'
    fileMap.processAs = 'arrayItem'
    const data = { id: 'uuid' }
    const name = getResourceName(fileMap, ['$', 'users', '[1]'], data)
    expect(name).toBe('uuid')
  })
})

describe('getResourceFileName', () => {
  let fileMap: FileMap
  beforeEach(() => {
    fileMap = {
      kind: 'AplTeamNetworkControl',
      envDir: '',
      jsonPathExpression: '',
      pathGlob: '',
      processAs: 'arrayItem',
      resourceGroup: 'team',
      resourceDir: '',
      loadToSpec: true,
    }
  })
  it('should return resource name for team arrayItem', () => {
    fileMap.jsonPathExpression = 'teamConfig.*.netpols[*]'
    fileMap.resourceGroup = 'team'
    fileMap.processAs = 'arrayItem'
    const data = { name: 'a' }
    const name = getResourceFileName(fileMap, ['$', 'teamConfig', 'demo', 'netpols', '[1]'], data)
    expect(name).toBe('a')
  })
  it('should return resource name for team mapItem', () => {
    fileMap.resourceGroup = 'team'
    fileMap.processAs = 'mapItem'
    const data = { name: 'b' }
    const name = getResourceFileName(fileMap, ['$', 'teamConfig', 'settings'], data)
    expect(name).toBe('settings')
  })
  it('should return resource for platform mapItem', () => {
    fileMap.resourceGroup = 'platformSettings'
    fileMap.processAs = 'mapItem'
    const data = {}
    const name = getResourceFileName(fileMap, ['$', 'dns'], data)
    expect(name).toBe('dns')
  })
  it('should return resource for platform arrayItem', () => {
    fileMap.resourceGroup = 'users'
    fileMap.processAs = 'arrayItem'
    const data = { id: 'c' }
    const name = getResourceFileName(fileMap, ['$', 'users', '[1]'], data)
    expect(name).toBe('c')
  })
})

describe('getTeamNameFromJsonPath', () => {
  it('should return team name', () => {
    const name = getTeamNameFromJsonPath(['$', 'teamConfig', 'demo', 'netpols', '[1]'])
    expect(name).toBe('demo')
  })
})

describe('getFilePath', () => {
  it('should return team name', () => {
    const fileMap: FileMap = {
      kind: 'AplTeamNetworkControl',
      envDir: '/tmp',
      jsonPathExpression: '',
      pathGlob: '',
      processAs: 'arrayItem',
      resourceGroup: 'team',
      resourceDir: 'netpols',
      loadToSpec: true,
    }
    const jsonPath = ['$', 'teamConfig', 'demo', 'netpols', '[1]']
    const data = { name: 'a' }
    const filePath = getFilePath(fileMap, jsonPath, data, '')
    expect(filePath).toBe('/tmp/env/teams/demo/netpols/a.yaml')
  })

  it('should return file path for platfrom dns', () => {
    const fileMap: FileMap = {
      kind: 'AplDns',
      envDir: '/tmp',
      jsonPathExpression: '',
      pathGlob: '',
      processAs: 'mapItem',
      resourceGroup: 'platformSettings',
      resourceDir: 'settings',
      loadToSpec: true,
    }
    const jsonPath = ['$', 'dns']
    const data = { name: 'a' }
    const filePath = getFilePath(fileMap, jsonPath, data, '')
    expect(filePath).toBe('/tmp/env/settings/dns.yaml')
  })
})

describe('getFileMap', () => {
  it('should return filemap for sealedsecrets', () => {
    const map = getFileMap('AplTeamSecret', '/tmp')
    expect(map.kind).toBe('AplTeamSecret')
  })
})

describe('sortTeamConfigArraysByName', () => {
  it('should sort arrays with name property in teamConfig', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          services: [
            { name: 'zebra', port: 80 },
            { name: 'alpha', port: 81 },
            { name: 'beta', port: 82 },
          ],
          builds: [
            { name: 'charlie', image: 'img1' },
            { name: 'alpha', image: 'img2' },
          ],
        },
        'team-b': {
          workloads: [
            { name: 'delta', replicas: 2 },
            { name: 'bravo', replicas: 1 },
          ],
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result.teamConfig['team-a'].services[0].name).toBe('alpha')
    expect(result.teamConfig['team-a'].services[1].name).toBe('beta')
    expect(result.teamConfig['team-a'].services[2].name).toBe('zebra')

    expect(result.teamConfig['team-a'].builds[0].name).toBe('alpha')
    expect(result.teamConfig['team-a'].builds[1].name).toBe('charlie')

    expect(result.teamConfig['team-b'].workloads[0].name).toBe('bravo')
    expect(result.teamConfig['team-b'].workloads[1].name).toBe('delta')
  })

  it('should not sort arrays without name property', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          items: [
            { id: 'third', value: 3 },
            { id: 'first', value: 1 },
            { id: 'second', value: 2 },
          ],
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result.teamConfig['team-a'].items[0].id).toBe('third')
    expect(result.teamConfig['team-a'].items[1].id).toBe('first')
    expect(result.teamConfig['team-a'].items[2].id).toBe('second')
  })

  it('should handle empty arrays', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          services: [],
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result.teamConfig['team-a'].services).toEqual([])
  })

  it('should handle missing teamConfig', () => {
    const spec = {
      apps: {
        app1: { enabled: true },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result).toEqual(spec)
  })

  it('should handle null or undefined name values', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          services: [
            { name: 'zebra', port: 80 },
            { name: null, port: 81 },
            { name: 'alpha', port: 82 },
            { name: undefined, port: 83 },
          ],
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    // Null and undefined are sorted first (empty string equivalents), then alphabetically
    expect(result.teamConfig['team-a'].services[0].name).toBeNull()
    expect(result.teamConfig['team-a'].services[1].name).toBeUndefined()
    expect(result.teamConfig['team-a'].services[2].name).toBe('alpha')
    expect(result.teamConfig['team-a'].services[3].name).toBe('zebra')
  })

  it('should not modify non-array properties', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          services: [
            { name: 'zebra', port: 80 },
            { name: 'alpha', port: 81 },
          ],
          settings: {
            foo: 'bar',
          },
          description: 'team description',
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result.teamConfig['team-a'].settings).toEqual({ foo: 'bar' })
    expect(result.teamConfig['team-a'].description).toBe('team description')
    expect(result.teamConfig['team-a'].services[0].name).toBe('alpha')
  })

  it('should sort case-insensitively', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          services: [
            { name: 'Zebra', port: 80 },
            { name: 'alpha', port: 81 },
            { name: 'Beta', port: 82 },
          ],
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result.teamConfig['team-a'].services[0].name).toBe('alpha')
    expect(result.teamConfig['team-a'].services[1].name).toBe('Beta')
    expect(result.teamConfig['team-a'].services[2].name).toBe('Zebra')
  })

  it('should handle single item arrays', () => {
    const spec = {
      teamConfig: {
        'team-a': {
          services: [{ name: 'only-one', port: 80 }],
        },
      },
    }

    const result = sortTeamConfigArraysByName(spec)

    expect(result.teamConfig['team-a'].services).toEqual([{ name: 'only-one', port: 80 }])
  })
})

describe('sortUserArraysByName', () => {
  it('should sort users array by email alphabetically', () => {
    const spec = {
      users: [
        { email: 'zoe@example.com', name: 'Zoe' },
        { email: 'alice@example.com', name: 'Alice' },
        { email: 'bob@example.com', name: 'Bob' },
      ],
    }

    const result = sortUserArraysByName(spec)

    expect(result.users[0].email).toBe('alice@example.com')
    expect(result.users[1].email).toBe('bob@example.com')
    expect(result.users[2].email).toBe('zoe@example.com')
  })

  it('should handle null or undefined email values', () => {
    const spec = {
      users: [
        { email: 'zoe@example.com', name: 'Zoe' },
        { email: null, name: 'No Email 1' },
        { email: 'alice@example.com', name: 'Alice' },
        { email: undefined, name: 'No Email 2' },
      ],
    }

    const result = sortUserArraysByName(spec)

    // Null and undefined are sorted first (empty string equivalents), then alphabetically
    expect(result.users[0].email).toBeNull()
    expect(result.users[1].email).toBeUndefined()
    expect(result.users[2].email).toBe('alice@example.com')
    expect(result.users[3].email).toBe('zoe@example.com')
  })

  it('should sort case-insensitively', () => {
    const spec = {
      users: [
        { email: 'Zoe@example.com', name: 'Zoe' },
        { email: 'alice@example.com', name: 'Alice' },
        { email: 'Bob@example.com', name: 'Bob' },
      ],
    }

    const result = sortUserArraysByName(spec)

    expect(result.users[0].email).toBe('alice@example.com')
    expect(result.users[1].email).toBe('Bob@example.com')
    expect(result.users[2].email).toBe('Zoe@example.com')
  })

  it('should not sort if users array is empty', () => {
    const spec = {
      users: [],
    }

    const result = sortUserArraysByName(spec)

    expect(result.users).toEqual([])
  })

  it('should not sort if users is not an array', () => {
    const spec = {
      users: 'not an array',
    }

    const result = sortUserArraysByName(spec)

    expect(result.users).toBe('not an array')
  })

  it('should not sort if users is undefined', () => {
    const spec = {
      otherData: 'some data',
    }

    const result = sortUserArraysByName(spec)

    expect(result).toEqual(spec)
  })

  it('should not sort if first user has no email property', () => {
    const spec = {
      users: [
        { name: 'Zoe', id: 3 },
        { name: 'Alice', id: 1 },
        { name: 'Bob', id: 2 },
      ],
    }

    const result = sortUserArraysByName(spec)

    // Order should remain unchanged
    expect(result.users[0].name).toBe('Zoe')
    expect(result.users[1].name).toBe('Alice')
    expect(result.users[2].name).toBe('Bob')
  })

  it('should handle single user array', () => {
    const spec = {
      users: [{ email: 'only@example.com', name: 'Only User' }],
    }

    const result = sortUserArraysByName(spec)

    expect(result.users).toEqual([{ email: 'only@example.com', name: 'Only User' }])
  })

  it('should handle users with identical emails', () => {
    const spec = {
      users: [
        { email: 'same@example.com', name: 'User 1' },
        { email: 'same@example.com', name: 'User 2' },
        { email: 'same@example.com', name: 'User 3' },
      ],
    }

    const result = sortUserArraysByName(spec)

    // All should have the same email, order may vary but should be stable
    expect(result.users.length).toBe(3)
    expect(result.users.every((u) => u.email === 'same@example.com')).toBe(true)
  })

  it('should not modify other properties in spec', () => {
    const spec = {
      users: [
        { email: 'zoe@example.com', name: 'Zoe' },
        { email: 'alice@example.com', name: 'Alice' },
      ],
      apps: {
        app1: { enabled: true },
      },
      cluster: {
        name: 'test-cluster',
      },
    }

    const result = sortUserArraysByName(spec)

    expect(result.apps).toEqual({ app1: { enabled: true } })
    expect(result.cluster).toEqual({ name: 'test-cluster' })
    expect(result.users[0].email).toBe('alice@example.com')
  })

  it('should handle users array with null first element', () => {
    const spec = {
      users: [null, { email: 'alice@example.com', name: 'Alice' }],
    }

    const result = sortUserArraysByName(spec)

    // Should not sort if first element is null
    expect(result.users[0]).toBeNull()
    expect(result.users[1].email).toBe('alice@example.com')
  })

  it('should mutate the original spec object', () => {
    const spec = {
      users: [
        { email: 'zoe@example.com', name: 'Zoe' },
        { email: 'alice@example.com', name: 'Alice' },
      ],
    }

    const result = sortUserArraysByName(spec)

    // The function should return the same reference (mutates in place)
    expect(result).toBe(spec)
    expect(spec.users[0].email).toBe('alice@example.com')
  })
})

describe('AplCatalog', () => {
  const envDir = '/tmp/values'

  const catalogFileMap: FileMap = {
    kind: 'AplCatalog',
    envDir,
    jsonPathExpression: '$.catalogs.*',
    pathGlob: `${envDir}/env/catalogs/*.yaml`,
    processAs: 'mapItem',
    resourceGroup: 'platformCatalogs',
    resourceDir: 'catalogs',
    loadToSpec: true,
  }

  describe('getFileMap', () => {
    it('should return the AplCatalog file map', () => {
      const map = getFileMap('AplCatalog', envDir)
      expect(map.kind).toBe('AplCatalog')
      expect(map.processAs).toBe('mapItem')
      expect(map.resourceGroup).toBe('platformCatalogs')
      expect(map.resourceDir).toBe('catalogs')
      expect(map.jsonPathExpression).toBe('$.catalogs.*')
      expect(map.loadToSpec).toBe(true)
    })
  })

  describe('getResourceFileName', () => {
    it('should return the map key as file name', () => {
      const data = { name: 'my-catalog', repositoryUrl: 'https://example.com/charts.git' }
      const jsonPath = ['$', 'catalogs', 'default']
      const name = getResourceFileName(catalogFileMap, jsonPath, data)
      expect(name).toBe('default')
    })

    it('should use the map key even when it differs from data.name', () => {
      const data = { name: 'production-charts', repositoryUrl: 'https://example.com/charts.git' }
      const jsonPath = ['$', 'catalogs', 'prod']
      const name = getResourceFileName(catalogFileMap, jsonPath, data)
      expect(name).toBe('prod')
    })
  })

  describe('getResourceName', () => {
    it('should return the map key as resource name', () => {
      const data = { name: 'my-catalog', repositoryUrl: 'https://example.com/charts.git' }
      const jsonPath = ['$', 'catalogs', 'default']
      const name = getResourceName(catalogFileMap, jsonPath, data)
      expect(name).toBe('default')
    })

    it('should use the map key even when it differs from data.name', () => {
      const data = { name: 'production-charts', repositoryUrl: 'https://example.com/charts.git' }
      const jsonPath = ['$', 'catalogs', 'custom-catalog']
      const name = getResourceName(catalogFileMap, jsonPath, data)
      expect(name).toBe('custom-catalog')
    })
  })

  describe('getFilePath', () => {
    it('should return the correct file path for a catalog', () => {
      const data = { name: 'default', repositoryUrl: 'https://example.com/charts.git' }
      const jsonPath = ['$', 'catalogs', 'default']
      const filePath = getFilePath(catalogFileMap, jsonPath, data, '')
      expect(filePath).toBe('/tmp/values/env/catalogs/default.yaml')
    })

    it('should use the map key for the file name, not data.name', () => {
      const data = { name: 'production-charts', repositoryUrl: 'https://example.com/charts.git' }
      const jsonPath = ['$', 'catalogs', 'prod']
      const filePath = getFilePath(catalogFileMap, jsonPath, data, '')
      expect(filePath).toBe('/tmp/values/env/catalogs/prod.yaml')
    })
  })

  describe('getJsonPath', () => {
    it('should return the correct json path for a catalog file', () => {
      const jsonPath = getJsonPath(catalogFileMap, '/tmp/values/env/catalogs/default.yaml')
      expect(jsonPath).toBe('catalogs.default')
    })

    it('should return the correct json path for a different catalog name', () => {
      const jsonPath = getJsonPath(catalogFileMap, '/tmp/values/env/catalogs/custom.yaml')
      expect(jsonPath).toBe('catalogs.custom')
    })
  })

  describe('renderManifest', () => {
    it('should render the manifest with full spec data', () => {
      const data = {
        name: 'default',
        repositoryUrl: 'https://github.com/linode/apl-charts.git',
        branch: 'main',
        enabled: true,
      }
      const jsonPath = ['$', 'catalogs', 'default']
      const manifest = renderManifest(catalogFileMap, jsonPath, data)

      expect(manifest.kind).toBe('AplCatalog')
      expect(manifest.metadata.name).toBe('default')
      expect(manifest.spec).toEqual(data)
    })

    it('should not add labels for platform catalog resources', () => {
      const data = { name: 'default', repositoryUrl: 'https://example.com/charts.git', branch: 'main', enabled: true }
      const jsonPath = ['$', 'catalogs', 'default']
      const manifest = renderManifest(catalogFileMap, jsonPath, data)

      expect(manifest.metadata.labels).toBeUndefined()
    })

    it('should preserve spec.name in the manifest (not omitted)', () => {
      const data = {
        name: 'production-charts',
        repositoryUrl: 'https://example.com/charts.git',
        branch: 'main',
        enabled: true,
      }
      const jsonPath = ['$', 'catalogs', 'prod']
      const manifest = renderManifest(catalogFileMap, jsonPath, data)

      expect(manifest.metadata.name).toBe('prod')
      expect(manifest.spec.name).toBe('production-charts')
    })

    it('should include optional fields like secretName in spec', () => {
      const data = {
        name: 'private-catalog',
        repositoryUrl: 'https://example.com/private-charts.git',
        branch: 'v2',
        enabled: false,
        secretName: 'git-credentials',
      }
      const jsonPath = ['$', 'catalogs', 'private']
      const manifest = renderManifest(catalogFileMap, jsonPath, data)

      expect(manifest.spec.secretName).toBe('git-credentials')
      expect(manifest.spec.enabled).toBe(false)
      expect(manifest.spec.branch).toBe('v2')
    })
  })

  describe('saveResourceGroupToFiles', () => {
    afterEach(() => {
      jest.clearAllMocks()
    })

    it('should save a single catalog to a file', async () => {
      const valuesPublic = {
        catalogs: {
          default: {
            name: 'default',
            repositoryUrl: 'https://github.com/linode/apl-charts.git',
            branch: 'main',
            enabled: true,
          },
        },
      }

      await saveResourceGroupToFiles(catalogFileMap, valuesPublic, {}, { writeValuesToFile })

      expect(writeValuesToFile).toHaveBeenCalledTimes(1)
      expect(writeValuesToFile).toHaveBeenCalledWith(
        '/tmp/values/env/catalogs/default.yaml',
        expect.objectContaining({
          kind: 'AplCatalog',
          metadata: { name: 'default' },
          spec: valuesPublic.catalogs.default,
        }),
      )
    })

    it('should save multiple catalogs to separate files', async () => {
      const valuesPublic = {
        catalogs: {
          default: {
            name: 'default',
            repositoryUrl: 'https://github.com/linode/apl-charts.git',
            branch: 'main',
            enabled: true,
          },
          custom: {
            name: 'custom-charts',
            repositoryUrl: 'https://example.com/charts.git',
            branch: 'v2',
            enabled: false,
          },
        },
      }

      await saveResourceGroupToFiles(catalogFileMap, valuesPublic, {}, { writeValuesToFile })

      expect(writeValuesToFile).toHaveBeenCalledTimes(2)
      expect(writeValuesToFile).toHaveBeenCalledWith(
        '/tmp/values/env/catalogs/default.yaml',
        expect.objectContaining({
          kind: 'AplCatalog',
          metadata: { name: 'default' },
        }),
      )
      expect(writeValuesToFile).toHaveBeenCalledWith(
        '/tmp/values/env/catalogs/custom.yaml',
        expect.objectContaining({
          kind: 'AplCatalog',
          metadata: { name: 'custom' },
          spec: valuesPublic.catalogs.custom,
        }),
      )
    })

    it('should not write anything when there are no catalogs', async () => {
      await saveResourceGroupToFiles(catalogFileMap, {}, {}, { writeValuesToFile })

      expect(writeValuesToFile).not.toHaveBeenCalled()
    })
  })
})

describe('loading dynamic cluster values', () => {
  const { getGitCredentials, getOldGitCredentials } = require('../common/git-config')
  const { resolveApiServerEndpoint } = require('../common/k8s')
  const originalNodeEnv = process.env.NODE_ENV

  beforeEach(async () => {
    process.env.NODE_ENV = 'production'
    getGitCredentials.mockResolvedValue({ repoUrl: 'test-repo' })
  })

  afterEach(async () => {
    process.env.NODE_ENV = originalNodeEnv
    jest.resetAllMocks()
  })

  describe('attachClusterValues', () => {
    const mockGitConfig: Record<string, any> = {
      repoUrl: 'test-repo',
      branch: 'main',
      email: 'pipeline@cluster.local',
      username: undefined,
    }
    let mockCluster: Record<string, any>
    let deps: { loadToSpec: jest.Mock }

    beforeEach(() => {
      mockCluster = { name: 'demo', provider: 'linode' }
      deps = {
        loadToSpec: jest.fn(async (spec, fileMap: FileMap) => {
          if (fileMap.kind === 'AplCluster') {
            await Promise.resolve()
            set(spec, 'cluster', mockCluster)
          }
        }),
      }
    })

    afterEach(() => {
      jest.clearAllMocks()
    })

    it('attaches the resolved endpoint and Git configuration to the loaded values', async () => {
      resolveApiServerEndpoint.mockResolvedValue({ ips: ['172.233.54.96'], port: 8443 })
      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual({
        ...mockCluster,
        apiServerIps: ['172.233.54.96'],
        apiServerPort: 8443,
      })
      expect(values.otomi.git).toEqual(mockGitConfig)
      expect(getGitCredentials).toHaveBeenCalledTimes(1)
      expect(resolveApiServerEndpoint).toHaveBeenCalledTimes(1)
      expect(writeValuesToFile).toHaveBeenCalledTimes(1)
    })

    it('attaches only git config if resolution finds no endpoint', async () => {
      resolveApiServerEndpoint.mockResolvedValue(undefined)
      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual(mockCluster)
      expect(values.otomi.git).toEqual(mockGitConfig)
      expect(getGitCredentials).toHaveBeenCalledTimes(1)
      expect(resolveApiServerEndpoint).toHaveBeenCalledTimes(1)
      expect(writeValuesToFile).not.toHaveBeenCalled()
    })

    it('attaches only git config if when resolution fails', async () => {
      resolveApiServerEndpoint.mockRejectedValue(new Error('unreachable'))
      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual(mockCluster)
      expect(values.otomi.git).toEqual(mockGitConfig)
      expect(getGitCredentials).toHaveBeenCalledTimes(1)
      expect(resolveApiServerEndpoint).toHaveBeenCalledTimes(1)
      expect(writeValuesToFile).not.toHaveBeenCalled()
    })

    it('keeps cluster values if resolution finds no endpoint', async () => {
      resolveApiServerEndpoint.mockResolvedValue(undefined)
      mockCluster = {
        ...mockCluster,
        apiServerIps: ['172.233.54.96'],
        apiServerPort: 8443,
      }
      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual(mockCluster)
      expect(resolveApiServerEndpoint).toHaveBeenCalledTimes(1)
      expect(writeValuesToFile).not.toHaveBeenCalled()
    })

    it('keeps cluster values if when resolution fails', async () => {
      resolveApiServerEndpoint.mockRejectedValue(new Error('unreachable'))
      mockCluster = {
        ...mockCluster,
        apiServerIps: ['172.233.54.96'],
        apiServerPort: 8443,
      }
      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual(mockCluster)
      expect(resolveApiServerEndpoint).toHaveBeenCalledTimes(1)
      expect(writeValuesToFile).not.toHaveBeenCalled()
    })

    it('in test mode, preserves a loaded endpoint and defaults its missing port', async () => {
      process.env.NODE_ENV = 'test'
      mockCluster.apiServerIps = ['1.2.3.4']

      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual({ ...mockCluster, apiServerPort: 6443 })
      expect(resolveApiServerEndpoint).not.toHaveBeenCalled()
      expect(writeValuesToFile).not.toHaveBeenCalled()
    })

    it('in test mode, preserves a loaded endpoint and its configured port', async () => {
      process.env.NODE_ENV = 'test'
      mockCluster.apiServerIps = ['1.2.3.4']
      mockCluster.apiServerPort = 1234

      const values = await loadValues('/tmp/values', deps)

      expect(values.cluster).toEqual(mockCluster)
      expect(resolveApiServerEndpoint).not.toHaveBeenCalled()
      expect(writeValuesToFile).not.toHaveBeenCalled()
    })
  })

  describe('attachGitConfig', () => {
    it('should set otomi.git from stored git config, with added defaults', async () => {
      const spec = {}
      await attachGitConfig(spec)
      expect((spec as any).otomi.git).toEqual({ repoUrl: 'test-repo', branch: 'main', email: 'pipeline@cluster.local' })
    })

    it('should return the same spec object (mutates in place)', async () => {
      const spec = { existing: 'value' }
      const result = await attachGitConfig(spec)
      expect(result).toBe(spec)
    })

    it('should preserve existing otomi keys outside of git', async () => {
      const spec = { otomi: { adminPassword: 'secret', git: { repoUrl: 'old' } } }
      await attachGitConfig(spec)
      expect((spec as any).otomi.adminPassword).toBe('secret')
      expect((spec as any).otomi.git.repoUrl).toBe('test-repo')
    })

    it('should preserve current values in test mode', async () => {
      process.env.NODE_ENV = 'test'
      const spec = { otomi: { adminPassword: 'secret', git: { repoUrl: 'old' } } }
      await attachGitConfig(spec)
      expect((spec as any).otomi.adminPassword).toBe('secret')
      expect((spec as any).otomi.git.repoUrl).toBe('old')
    })

    it('should only set defaults in test mode', async () => {
      process.env.NODE_ENV = 'test'
      const spec = { otomi: { adminPassword: 'secret' } }
      await attachGitConfig(spec)
      expect((spec as any).otomi.git).toEqual({
        repoUrl: 'http://git-server.git-server.svc.cluster.local/otomi/values.git',
        branch: 'main',
        email: 'pipeline@cluster.local',
        username: 'otomi-admin',
      })
    })

    it('should attach all fields returned by getGitCredentials', async () => {
      getGitCredentials.mockResolvedValueOnce({
        repoUrl: 'https://git.example.com',
        username: 'admin',
        branch: 'main',
      })
      const spec = {}
      await attachGitConfig(spec)
      expect((spec as any).otomi.git).toEqual({
        repoUrl: 'https://git.example.com',
        username: 'admin',
        branch: 'main',
        email: 'pipeline@cluster.local',
      })
    })

    it('should fall back to getOldGitCredentials if getGitCredentials is not available', async () => {
      getGitCredentials.mockResolvedValueOnce(undefined)
      getOldGitCredentials.mockResolvedValueOnce({
        repoUrl: 'https://gitea.example.com',
        username: 'admin',
        branch: 'main',
      })
      const spec = {}
      await attachGitConfig(spec)
      expect((spec as any).otomi.git).toEqual({
        repoUrl: 'https://gitea.example.com',
        username: 'admin',
        branch: 'main',
        email: 'pipeline@cluster.local',
      })
    })
  })
})
