import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { load } from 'js-yaml'

interface WorkflowStep {
  id?: string
  run?: string
}

const workflow = load(readFileSync(path.resolve(__dirname, '../../.github/workflows/integration.yml'), 'utf8')) as {
  jobs: Record<string, { steps: WorkflowStep[] }>
}

const getScript = (job: string, id: string): string => {
  const script = workflow.jobs[job].steps.find((step) => step.id === id)?.run
  if (!script) throw new Error(`Missing script: ${job}/${id}`)
  return script
}

describe('integration workflow component selection', () => {
  let cwd: string

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'apl-integration-test-'))
  })

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true })
  })

  const run = (script: string, env: Record<string, string>): void => {
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd,
      env: { ...process.env, ...env },
      stdio: 'pipe',
    })
  }

  const deploy = (core: string, api = '', console = '', disableORCS = 'false'): string[] => {
    const output = path.join(cwd, 'outputs')
    run(getScript('preprocess-input', 'image-tags'), {
      CORE_REF: core,
      API_BRANCH: api,
      CONSOLE_BRANCH: console,
      GITHUB_OUTPUT: output,
    })
    const tags = Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    )
    run(
      `
        helm() { printf '%s\\0' "$@" > "$HELM_ARGS"; }
        kubectl() { echo "Unexpected kubectl call" >&2; return 1; }
        ${getScript('deploy-to-cluster', 'apl-install')}
      `,
      {
        HELM_ARGS: path.join(cwd, 'helm-args'),
        CORE_TAG: tags['core-tag'],
        API_TAG: tags['api-tag'] || '',
        CONSOLE_TAG: tags['console-tag'] || '',
        INSTALL_PROFILE: 'minimal',
        LKE_TIER: 'standard',
        DOMAIN: 'integration.example.com',
        DOMAIN_ZONE: 'Zone-Linode',
        LINODE_DNS_ZONE: 'example.com',
        LINODE_DNS_TOKEN: 'test-token',
        LINODE_CLUSTER_ID: '123',
        LINODE_CLUSTER_CONTEXT: 'test-context',
        CERTIFICATE: 'gen_custom_ca',
        IS_PRE_INSTALLED: 'false',
        DISABLE_ORCS: disableORCS,
        BYO_GIT: 'false',
        LKE_APL_FIREWALL_INBOUND_RULES: '',
        GITHUB_REF: 'refs/heads/workflow-branch',
      },
    )
    return readFileSync(path.join(cwd, 'helm-args'), 'utf8').split('\0').slice(0, -1)
  }

  it('deploys a console feature branch independently of main core and API', () => {
    const args = deploy('main', 'main', 'feature/new-page')
    expect(args).toEqual(
      expect.arrayContaining([
        'otomi.version=main',
        'image.repository=docker.io/linode/apl-core',
        'apps.apl-operator._rawValues.image.repository=docker.io/linode/apl-core',
        'apps.otomi-api._rawValues.image.repository=docker.io/linode/apl-api',
        'apps.otomi-api._rawValues.image.tag=main',
        'apps.otomi-console._rawValues.image.repository=docker.io/linode/apl-console',
        'apps.otomi-console._rawValues.image.tag=feature-new-page',
        'apps.otomi-console._rawValues.image.pullPolicy=Always',
      ]),
    )
  })

  it('normalizes each branch independently and passes numeric tags as strings', () => {
    const args = deploy('feature/core', '123', 'fix/console', 'true')
    expect(args).toEqual(
      expect.arrayContaining([
        'otomi.version=feature-core',
        'apps.otomi-console._rawValues.image.tag=fix-console',
        'apps.otomi-api._rawValues.image.pullPolicy=Always',
        'otomi.useORCS=false',
      ]),
    )
    expect(args[args.indexOf('apps.otomi-api._rawValues.image.tag=123') - 1]).toBe('--set-string')
    expect(args.some((arg) => arg.includes('ghcr.io'))).toBe(false)
  })

  it('preserves bundled API and console versions when their inputs are empty', () => {
    const args = deploy('v6.0.0')
    expect(args).toContain('otomi.version=v6.0.0')
    expect(args.some((arg) => arg.startsWith('apps.otomi-api.'))).toBe(false)
    expect(args.some((arg) => arg.startsWith('apps.otomi-console.'))).toBe(false)
  })

  it.each(['-invalid', 'a'.repeat(129)])('rejects invalid image tags before provisioning: %s', (ref) => {
    expect(() =>
      run(getScript('preprocess-input', 'image-tags'), {
        CORE_REF: ref,
        API_BRANCH: '',
        CONSOLE_BRANCH: '',
        GITHUB_OUTPUT: path.join(cwd, 'outputs'),
      }),
    ).toThrow('Invalid image tag for core')
  })
})
