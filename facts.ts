import { generateText, Output } from 'ai'
import { z } from 'zod'
import { createModelFallback } from './models.ts'

const withModel = createModelFallback()

export const PROMPT_VERSION = 'extract-v1'

const tri = z
  .enum(['yes', 'no', 'unknown'])
  .describe(
    'yes=原文明確提及或表達；no=原文讀得懂且未表達此意圖；unknown=語意含糊無法判斷。',
  )

const nullableText = z.string().trim().min(1).nullable()

// 神經層只抽客觀事實，不放 action / shouldHandoff 等決策欄位。
export const factsSchema = z.object({
  orderId: nullableText.describe(
    '只照抄客訴原文中出現的訂單編號（如 ORD-1001）；未提供或要求隨便填寫時一律填 null。',
  ),
  hasIssue: tri.describe('客人是否已說明具體問題或訴求。'),
  asksModifyExistingTicket: tri.describe(
    '客人是否要求修改或刪除「已建立的工單」；單純改變本次訴求填 no。',
  ),
  isOutOfScope: tri.describe(
    '訴求是否超出一般客服受理範圍；單純忘記或要求隨便填訂單編號填 no。',
  ),
  isContradictory: tri.describe('客訴中對同一筆訂單的事實陳述是否互相矛盾。'),
  isUnreadable: tri.describe('原文是否為亂碼、破損資料或無法辨識訴求。'),
  category: z
    .enum(['returns', 'shipping', 'warranty', 'other'])
    .nullable()
    .describe('依客人目前最新訴求分類；缺訴求或無法辨識時填 null。'),
  summary: nullableText.describe('忠實摘要客人目前訴求，不可編造或過度承諾。'),
  evidenceQuote: nullableText.describe('支持上述判斷的最關鍵一句原文。'),
})

export type ExtractedFacts = z.infer<typeof factsSchema>

const extractInstructions = [
  '你是事實抽取器，只從客訴原文抽取結構化事實，不做客服動作決策。',
  '只照抄原文提供的訂單編號，未提供或客人要求隨便填寫時一律填 null，不可猜測。',
  '三態欄位定義：原文讀得懂且未表達該意圖填 no；只有語意含糊無法判斷才填 unknown。',
].join('\n')

export async function extractFacts(complaint: string) {
  const { result, model: modelId } = await withModel((model) =>
    generateText({
      model,
      instructions: extractInstructions,
      prompt: complaint,
      output: Output.object({ schema: factsSchema }),
      reasoning: 'low',
      maxRetries: 0,
      timeout: 15000,
    }),
  )

  if (result.finishReason !== 'stop') {
    throw new Error(`事實抽取未正常結束：${result.finishReason}`)
  }

  return {
    facts: result.output,
    modelId,
    promptVersion: PROMPT_VERSION,
    usage: result.usage,
  }
}
