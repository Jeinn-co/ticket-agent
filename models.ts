import { ApiError } from '@google/genai'

// 依序嘗試；前一個回 503 就降到下一個。
export const GEMINI_MODELS = [
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
] as const

// 同一個 run 內降級後就留在該模型，不再回頭試已經 503 的。
export function createModelFallback(models: readonly string[] = modelList()) {
  let index = 0
  return async function call<T>(request: (model: string) => Promise<T>) {
    for (;;) {
      const model = models[index]!
      try {
        return { model, result: await request(model) }
      } catch (err) {
        const isLast = index === models.length - 1
        if (!(err instanceof ApiError) || err.status !== 503 || isLast) throw err
        index += 1
        console.warn(`\n[${model}] 503，改用 ${models[index]}`)
      }
    }
  }
}

function modelList(): readonly string[] {
  const env = process.env.GEMINI_MODEL
  return env ? [env] : GEMINI_MODELS
}
