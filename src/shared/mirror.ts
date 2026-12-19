/**
 * GitHub 网站镜像加速：主站 github.com 访问异常时自动重定向到镜像域名（默认 5github.com，可自定义），
 * 并在镜像站上启用汉化、下载加速与全部增强功能；下载、Raw、Git 克隆路径不重定向到镜像，
 * 镜像站页面中的下载/克隆/图片加速仍还原回原 github.com 地址后再交给加速源。
 */
import { browser, type Browser } from 'wxt/browser'
import { isGitHubSite } from './github'
import { PAYMENT_FORM_HOST } from './payment-form'
import type { Settings } from './settings'

/** 默认镜像站点域名 */
export const DEFAULT_MIRROR_HOST = '5github.com'

/** 动态网络规则 ID：高优先级放行下载/Raw/Git 路径，低优先级把其余主站请求重定向到镜像 */
export const MIRROR_ALLOW_RULE_ID = 1
export const MIRROR_REDIRECT_RULE_ID = 2

const SCHEME_RE = /^[a-z][a-z\d+.-]*:\/\//i
const HOST_RE = /^[a-z\d_-]+(?:\.[a-z\d_-]+)*$/

/** 下载、Raw 文件与 Git 克隆路径：不重定向到镜像站 */
const MIRROR_DOWNLOAD_PATH_RE = /^\/[^/]+\/[^/]+\/(?:releases\/(?:latest\/)?download|archive|raw)\//i
const MIRROR_BLOB_PATH_RE = /^\/[^/]+\/[^/]+\/blob\/./i
const MIRROR_GIT_PATH_RE = /^\/[^/]+\/[^/]+\.git(?:$|\/)/i

/** declarativeNetRequest 放行正则（RE2 语法）：匹配 github.com 的下载、Raw 与 Git 克隆路径 */
const MIRROR_EXCLUDED_REGEX =
  '^https?://github\\.com/[^/]+/[^/]+(?:/(?:releases/(?:latest/)?download/|archive/|raw/|blob/.+[?&]raw=true(?:&|#|$))|\\.git(?:$|[/?#]))'
/** declarativeNetRequest 重定向正则（RE2 语法）：仅匹配主站 github.com，不匹配子域名 */
const MIRROR_REDIRECT_REGEX = '^https?://github\\.com(?:/|$)'

type DynamicRule = Browser.declarativeNetRequest.Rule

/**
 * 规范化输入的镜像域名：支持裸主机名或带 https:// 的地址；返回小写主机名（不含端口与末尾的点）。
 * 格式错误、带端口/用户名、或填写 GitHub 自身域名 / 付款托管页域名时返回 undefined
 */
export function normalizeMirrorHost(value: string): string | undefined {
  const text = value.trim()
  if (!text) return undefined
  let url: URL
  try {
    url = new URL(SCHEME_RE.test(text) ? text : `https://${text}`)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined
  const host = url.hostname.replace(/\.$/, '').toLowerCase()
  if (!HOST_RE.test(host) || isGitHubSite(host) || host === PAYMENT_FORM_HOST) return undefined
  return host
}

/** 读取存储中的镜像域名：不合法时回退到默认镜像 5github.com */
export function sanitizeMirrorHost(value: unknown): string {
  return typeof value === 'string' ? (normalizeMirrorHost(value) ?? DEFAULT_MIRROR_HOST) : DEFAULT_MIRROR_HOST
}

/** 镜像站点的主机权限模式 */
export function mirrorOriginPattern(host: string): string {
  return `https://${host}/*`
}

/** 镜像加速是否生效（跟随顶部总开关） */
export function isMirrorActive(settings: Pick<Settings, 'enabled' | 'mirror'>): boolean {
  return settings.enabled && settings.mirror
}

/** 当前生效的镜像主机名；未开启或域名不合法时为 undefined */
export function activeMirrorHost(settings: Pick<Settings, 'enabled' | 'mirror' | 'mirrorHost'>): string | undefined {
  return isMirrorActive(settings) ? normalizeMirrorHost(settings.mirrorHost) : undefined
}

/** 页面地址是否位于当前镜像站点 */
export function isMirrorUrl(url: URL, mirrorHost: string | undefined): boolean {
  return mirrorHost !== undefined && url.protocol === 'https:' && url.hostname.toLowerCase() === mirrorHost.toLowerCase()
}

/** 路径是否为下载、Raw 或 Git 克隆地址（不重定向到镜像站） */
export function isMirrorExcludedPath(pathname: string, search = ''): boolean {
  if (MIRROR_DOWNLOAD_PATH_RE.test(pathname) || MIRROR_GIT_PATH_RE.test(pathname)) return true
  return MIRROR_BLOB_PATH_RE.test(pathname) && new URLSearchParams(search).get('raw') === 'true'
}

/** 若 url 属于可重定向的 github.com 页面，返回对应的镜像站地址；否则返回 undefined */
export function mirrorRedirectUrl(url: URL, mirrorHost: string): string | undefined {
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.hostname.toLowerCase() !== 'github.com') {
    return undefined
  }
  if (isMirrorExcludedPath(url.pathname, url.search)) return undefined
  return `https://${mirrorHost}${url.pathname}${url.search}${url.hash}`
}

/** 若 url 位于当前镜像站点，返回对应的 github.com 原页面地址；否则返回 undefined */
export function mirrorOriginalUrl(url: URL, mirrorHost: string): string | undefined {
  if (!isMirrorUrl(url, mirrorHost)) return undefined
  return `https://github.com${url.pathname}${url.search}${url.hash}`
}

/** 当前是否已授予镜像站点的主机权限 */
export async function isMirrorSiteGranted(host: string): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: [mirrorOriginPattern(host)] })
  } catch {
    return false
  }
}

function buildMirrorRules(mirrorHost: string): DynamicRule[] {
  return [
    {
      id: MIRROR_ALLOW_RULE_ID,
      priority: 2,
      action: { type: 'allow' },
      condition: {
        regexFilter: MIRROR_EXCLUDED_REGEX,
        isUrlFilterCaseSensitive: false,
        resourceTypes: ['main_frame']
      }
    },
    {
      id: MIRROR_REDIRECT_RULE_ID,
      priority: 1,
      action: {
        type: 'redirect',
        redirect: { transform: { scheme: 'https', host: mirrorHost } }
      },
      condition: {
        regexFilter: MIRROR_REDIRECT_REGEX,
        isUrlFilterCaseSensitive: false,
        resourceTypes: ['main_frame']
      }
    }
  ]
}

function sameMirrorRules(current: readonly DynamicRule[], desired: readonly DynamicRule[]): boolean {
  if (current.length !== desired.length) return false
  const byId = new Map(current.map(rule => [rule.id, rule]))
  return desired.every(rule => {
    const existing = byId.get(rule.id)
    return (
      existing !== undefined &&
      existing.priority === rule.priority &&
      existing.action.type === rule.action.type &&
      existing.action.redirect?.transform?.scheme === rule.action.redirect?.transform?.scheme &&
      existing.action.redirect?.transform?.host === rule.action.redirect?.transform?.host &&
      existing.condition.regexFilter === rule.condition.regexFilter &&
      existing.condition.isUrlFilterCaseSensitive === rule.condition.isUrlFilterCaseSensitive &&
      existing.condition.resourceTypes?.length === rule.condition.resourceTypes?.length &&
      rule.condition.resourceTypes?.every((type, index) => existing.condition.resourceTypes?.[index] === type)
    )
  })
}

/** 同步 declarativeNetRequest 动态重定向规则；没有 declarativeNetRequest API 时忽略 */
export async function syncMirrorRules(settings: Pick<Settings, 'enabled' | 'mirror' | 'mirrorHost'>, granted: boolean): Promise<void> {
  const dnr = browser.declarativeNetRequest
  if (typeof dnr?.updateDynamicRules !== 'function' || typeof dnr?.getDynamicRules !== 'function') return
  const host = granted ? activeMirrorHost(settings) : undefined
  const desired = host ? buildMirrorRules(host) : []
  const existing = (await dnr.getDynamicRules()).filter(
    rule => rule.id === MIRROR_ALLOW_RULE_ID || rule.id === MIRROR_REDIRECT_RULE_ID
  )
  if (sameMirrorRules(existing, desired)) return
  await dnr.updateDynamicRules({
    removeRuleIds: existing.map(rule => rule.id),
    ...(desired.length > 0 ? { addRules: desired } : {})
  })
}
