import { setTimeout as delay } from 'node:timers/promises'
import { anthropic } from '@ai-sdk/anthropic'
import { google } from '@ai-sdk/google'
import { openai } from '@ai-sdk/openai'
import {
  APICallError,
  createProviderRegistry,
  type LanguageModel,
  RetryError,
} from 'ai'
import { z } from 'zod'
import { MODEL_CONFIG } from './models.config.ts'

const DAILY_DELAY_THRESHOLD_SECONDS = 120
const MAX_RETRIES_TRANSIENT = 2
const MAX_JITTER_SECONDS = 1

const violationSchema = z.object({
  quotaId: z.string().optional(),
  quotaValue: z.union([z.string(), z.number()]).optional(),
})

const detailSchema = z.object({
  '@type': z.string().optional(),
  retryDelay: z.string().optional(),
  violations: z.array(z.unknown()).optional(),
})

const errorBodySchema = z.object({
  error: z.object({
    details: z.array(z.unknown()).optional(),
  }),
})

type QuotaKind = 'daily' | 'minute' | 'unknown'

type QuotaInfo = {
  kind: QuotaKind
  retryDelaySeconds: number | undefined
}

const registry = createProviderRegistry({
  google,
  anthropic,
  openai,
})

function unwrapApiError(err: unknown): APICallError | undefined {
  let current: unknown = err
  while (RetryError.isInstance(current)) {
    current = current.lastError
  }
  return APICallError.isInstance(current) ? current : undefined
}

function isTimeoutError(err: unknown): boolean {
  let current: unknown = err
  while (RetryError.isInstance(current)) {
    current = current.lastError
  }
  return (
    typeof current === 'object' &&
    current !== null &&
    'name' in current &&
    current.name === 'TimeoutError'
  )
}

function withJitterSeconds(baseSeconds: number): number {
  return (
    Math.round((baseSeconds + Math.random() * MAX_JITTER_SECONDS) * 10) / 10
  )
}

function parseRetryDelaySeconds(raw: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)s$/.exec(raw.trim())
  if (!match) return undefined
  const seconds = Number(match[1])
  return Number.isFinite(seconds) ? seconds : undefined
}

function parseQuotaInfo(responseBody: string | undefined): QuotaInfo {
  if (!responseBody) return { kind: 'unknown', retryDelaySeconds: undefined }

  let json: unknown
  try {
    json = JSON.parse(responseBody)
  } catch {
    return { kind: 'unknown', retryDelaySeconds: undefined }
  }

  const parsed = errorBodySchema.safeParse(json)
  if (!parsed.success || !parsed.data.error.details) {
    return { kind: 'unknown', retryDelaySeconds: undefined }
  }

  let kind: QuotaKind = 'unknown'
  let retryDelaySeconds: number | undefined

  for (const rawDetail of parsed.data.error.details) {
    const detail = detailSchema.safeParse(rawDetail)
    if (!detail.success) continue

    const type = detail.data['@type']
    if (type?.endsWith('google.rpc.QuotaFailure') && detail.data.violations) {
      for (const rawViolation of detail.data.violations) {
        const violation = violationSchema.safeParse(rawViolation)
        if (!violation.success) continue

        const { quotaId, quotaValue } = violation.data
        if (
          quotaId?.includes('PerDay') ||
          quotaValue === '0' ||
          quotaValue === 0
        ) {
          kind = 'daily'
        } else if (kind !== 'daily' && quotaId?.includes('PerMinute')) {
          kind = 'minute'
        }
      }
    }

    if (type?.endsWith('google.rpc.RetryInfo') && detail.data.retryDelay) {
      retryDelaySeconds = parseRetryDelaySeconds(detail.data.retryDelay)
    }
  }

  // 沒標明額度種類但要求等待超過 120 秒，視為每日額度用完。
  if (
    kind === 'unknown' &&
    retryDelaySeconds !== undefined &&
    retryDelaySeconds > DAILY_DELAY_THRESHOLD_SECONDS
  ) {
    kind = 'daily'
  }

  return { kind, retryDelaySeconds }
}

function describeReason(err: APICallError, kind: QuotaKind): string {
  if (err.statusCode === 429) {
    if (kind === 'daily') return '429 每日額度用完'
    if (kind === 'minute') return '429 每分鐘額度用完'
    return '429 額度限制'
  }
  return err.statusCode !== undefined ? String(err.statusCode) : '連線錯誤'
}

export function createModelFallback() {
  const { provider } = MODEL_CONFIG
  const models = MODEL_CONFIG.models[provider]
  const statusCodes: readonly number[] = MODEL_CONFIG.fallbackStatusCodes

  let index = 0

  return async function withModel<T>(
    request: (model: LanguageModel) => Promise<T>,
    signal?: AbortSignal,
  ) {
    let retries = 0

    for (;;) {
      const modelId = models[index]
      const model = registry.languageModel(`${provider}:${modelId}`)

      try {
        return {
          model: modelId,
          result: await request(model),
        }
      } catch (err) {
        if (signal?.aborted) throw err

        const apiErr = unwrapApiError(err)
        const isTimeout = !apiErr && isTimeoutError(err)
        if (!apiErr && !isTimeout) throw err

        const quota = apiErr
          ? parseQuotaInfo(apiErr.responseBody)
          : { kind: 'unknown' as const, retryDelaySeconds: undefined }
        const isDailyQuota =
          apiErr?.statusCode === 429 && quota.kind === 'daily'
        const reason = apiErr
          ? describeReason(apiErr, quota.kind)
          : '逾時（TimeoutError）'
        const isRetryable = isTimeout || Boolean(apiErr?.isRetryable)
        const retryLimit =
          isTimeout || apiErr?.statusCode === 503
            ? Math.min(MODEL_CONFIG.maxRetries, MAX_RETRIES_TRANSIENT)
            : MODEL_CONFIG.maxRetries

        if (!isDailyQuota && isRetryable && retries < retryLimit) {
          const delaySeconds = withJitterSeconds(
            quota.retryDelaySeconds ?? 2 * 2 ** retries,
          )
          retries += 1
          console.warn(
            `${modelId} 遇到 ${reason}，等待 ${delaySeconds} 秒後重試（${retries}/${retryLimit}）`,
          )
          await delay(delaySeconds * 1000, undefined, { signal })
          continue
        }

        const canFallback =
          isTimeout ||
          isDailyQuota ||
          (apiErr?.statusCode !== undefined &&
            statusCodes.includes(apiErr.statusCode))

        if (!canFallback || index === models.length - 1) {
          throw err
        }

        index += 1
        retries = 0
        console.warn(`${modelId} → ${models[index]}（${reason}）`)
      }
    }
  }
}
