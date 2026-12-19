import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  activeMirrorHost,
  DEFAULT_MIRROR_HOST,
  isMirrorActive,
  isMirrorExcludedPath,
  isMirrorSiteGranted,
  isMirrorUrl,
  MIRROR_ALLOW_RULE_ID,
  MIRROR_REDIRECT_RULE_ID,
  mirrorOriginalUrl,
  mirrorOriginPattern,
  mirrorRedirectUrl,
  normalizeMirrorHost,
  sanitizeMirrorHost,
  syncMirrorRules
} from '../../../src/shared/mirror'
import { DEFAULT_SETTINGS } from '../../../src/shared/settings'
import { fakePermissions } from './fake-permissions'

beforeEach(() => {
  fakeBrowser.reset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('normalizeMirrorHost / sanitizeMirrorHost', () => {
  it('默认镜像为 5github.com，支持裸域名与 https 地址并规范化为小写主机名', () => {
    expect(DEFAULT_MIRROR_HOST).toBe('5github.com')
    expect(normalizeMirrorHost('5github.com')).toBe('5github.com')
    expect(normalizeMirrorHost('  https://KKGitHub.com/vuejs/core  ')).toBe('kkgithub.com')
    expect(normalizeMirrorHost('bgithub.xyz.')).toBe('bgithub.xyz')
  })

  it.each([
    '',
    '   ',
    'http://5github.com',
    'https://5github.com:8443',
    'https://user@5github.com',
    'https://github.com',
    'gist.github.com',
    'raw.githubusercontent.com',
    'www.zuora.com',
    'not a host'
  ])('非法或保留域名 %j → undefined，sanitize 回退到默认值', value => {
    expect(normalizeMirrorHost(value)).toBeUndefined()
    expect(sanitizeMirrorHost(value)).toBe(DEFAULT_MIRROR_HOST)
  })
})

describe('mirrorRedirectUrl / isMirrorExcludedPath', () => {
  it('主站普通页面重定向到镜像域名，保留路径、查询串与锚点', () => {
    expect(mirrorRedirectUrl(new URL('https://github.com/vuejs/core?tab=readme-ov-file#top'), '5github.com')).toBe(
      'https://5github.com/vuejs/core?tab=readme-ov-file#top'
    )
    expect(mirrorRedirectUrl(new URL('http://github.com/login'), 'kkgithub.com')).toBe('https://kkgithub.com/login')
  })

  it('子域名与非 GitHub 域名不重定向', () => {
    expect(mirrorRedirectUrl(new URL('https://gist.github.com/octocat'), '5github.com')).toBeUndefined()
    expect(mirrorRedirectUrl(new URL('https://api.github.com/repos/a/b'), '5github.com')).toBeUndefined()
    expect(mirrorRedirectUrl(new URL('https://example.com/a/b'), '5github.com')).toBeUndefined()
  })

  it.each([
    '/vuejs/core/releases/download/v3.5.0/vue.zip',
    '/vuejs/core/releases/latest/download/vue.zip',
    '/vuejs/core/archive/refs/heads/main.zip',
    '/vuejs/core/raw/main/README.md',
    '/vuejs/core/blob/main/README.md?raw=true',
    '/vuejs/core.git',
    '/vuejs/core.git/info/refs?service=git-upload-pack'
  ])('下载/Raw/Git 克隆路径 %s 不重定向到镜像', pathAndSearch => {
    const url = new URL(`https://github.com${pathAndSearch}`)
    expect(isMirrorExcludedPath(url.pathname, url.search)).toBe(true)
    expect(mirrorRedirectUrl(url, '5github.com')).toBeUndefined()
  })

  it('仓库主页、普通 blob 页面、.github.io 名称等照常重定向', () => {
    expect(mirrorRedirectUrl(new URL('https://github.com/vuejs/core/blob/main/README.md'), '5github.com')).toBe(
      'https://5github.com/vuejs/core/blob/main/README.md'
    )
    expect(mirrorRedirectUrl(new URL('https://github.com/vuejs/core.github.io'), '5github.com')).toBe(
      'https://5github.com/vuejs/core.github.io'
    )
  })

  it('mirrorOriginalUrl 将当前镜像站点还原回 github.com，非镜像站点返回 undefined', () => {
    expect(mirrorOriginalUrl(new URL('https://5github.com/vuejs/core?tab=readme-ov-file#top'), '5github.com')).toBe(
      'https://github.com/vuejs/core?tab=readme-ov-file#top'
    )
    expect(mirrorOriginalUrl(new URL('https://kkgithub.com/vuejs/core'), 'kkgithub.com')).toBe('https://github.com/vuejs/core')
    expect(mirrorOriginalUrl(new URL('http://5github.com/vuejs/core'), '5github.com')).toBeUndefined()
    expect(mirrorOriginalUrl(new URL('https://github.com/vuejs/core'), '5github.com')).toBeUndefined()
    expect(mirrorOriginalUrl(new URL('https://example.com/vuejs/core'), '5github.com')).toBeUndefined()
  })
})

describe('activeMirrorHost / isMirrorUrl', () => {
  it('总开关与镜像开关同时开启时返回规范化的镜像主机名', () => {
    expect(isMirrorActive(DEFAULT_SETTINGS)).toBe(false)
    expect(activeMirrorHost({ enabled: true, mirror: true, mirrorHost: '5github.com' })).toBe('5github.com')
    expect(activeMirrorHost({ enabled: false, mirror: true, mirrorHost: '5github.com' })).toBeUndefined()
    expect(isMirrorUrl(new URL('https://5github.com/vuejs/core'), '5github.com')).toBe(true)
    expect(isMirrorUrl(new URL('http://5github.com/vuejs/core'), '5github.com')).toBe(false)
  })

  it('isMirrorSiteGranted 校验镜像站点权限', async () => {
    expect(await isMirrorSiteGranted('5github.com')).toBe(false)
    await fakePermissions.grant([mirrorOriginPattern('5github.com')])
    expect(await isMirrorSiteGranted('5github.com')).toBe(true)
  })
})

describe('syncMirrorRules', () => {
  it('开启且已授权时写入放行与重定向规则，相同配置不重复写入，关闭时清除', async () => {
    const existing: unknown[] = []
    const getDynamicRules = vi.fn(async () => [...existing])
    const updateDynamicRules = vi.fn(async ({ removeRuleIds = [], addRules = [] }: { removeRuleIds?: number[]; addRules?: unknown[] }) => {
      for (const id of removeRuleIds) {
        const idx = existing.findIndex(item => (item as { id: number }).id === id)
        if (idx !== -1) existing.splice(idx, 1)
      }
      existing.push(...addRules)
    })
    fakeBrowser.declarativeNetRequest = { getDynamicRules, updateDynamicRules } as never

    await syncMirrorRules({ enabled: true, mirror: true, mirrorHost: '5github.com' }, true)
    expect(updateDynamicRules).toHaveBeenCalledTimes(1)
    expect(existing).toHaveLength(2)
    expect(existing.map(rule => (rule as { id: number }).id)).toEqual([MIRROR_ALLOW_RULE_ID, MIRROR_REDIRECT_RULE_ID])

    await syncMirrorRules({ enabled: true, mirror: true, mirrorHost: '5github.com' }, true)
    expect(updateDynamicRules).toHaveBeenCalledTimes(1)

    await syncMirrorRules({ enabled: true, mirror: true, mirrorHost: 'kkgithub.com' }, true)
    expect(updateDynamicRules).toHaveBeenCalledTimes(2)
    expect((existing[1] as { action: { redirect: { transform: { host: string } } } }).action.redirect.transform.host).toBe(
      'kkgithub.com'
    )

    await syncMirrorRules({ enabled: true, mirror: false, mirrorHost: 'kkgithub.com' }, true)
    expect(existing).toEqual([])
  })
})
