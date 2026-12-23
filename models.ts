import { APICallError, createProviderRegistry } from 'ai'
import type { LanguageModel } from 'ai'
import { google } from '@ai-sdk/google'
import { anthropic } from '@ai-sdk/anthropic'
import { openai } from '@ai-sdk/openai'
import { MODEL_CONFIG } from './models.config.ts'

const registry = createProviderRegistry({
  google,
  anthropic,
  openai,
})

export function createModelFallback() {
  const { provider } = MODEL_CONFIG
  const models = MODEL_CONFIG.models[provider]
  const statusCodes: readonly number[] =
    MODEL_CONFIG.fallbackStatusCodes

  let index = 0

  return async function withModel<T>(
    request: (model: LanguageModel) => Promise<T>,
  ) {
    for (;;) {
      const modelId = models[index]!
      const model = registry.languageModel(`${provider}:${modelId}`)

      try {
        return {
          model: modelId,
          result: await request(model),
        }
      } catch (err) {
        if (
          !APICallError.isInstance(err) ||
          err.statusCode === undefined ||
          !statusCodes.includes(err.statusCode) ||
          index === models.length - 1
        ) {
          throw err
        }

        index += 1
        console.warn(`${modelId} → ${models[index]}`)
      }
    }
  }
}
