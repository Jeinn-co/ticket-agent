import { generateText, Output } from 'ai'
import { z } from 'zod'
import { createModelFallback } from './models.ts'

const withModel = createModelFallback()

// 1. 客人提供原話，換題時只改這裡。
const complaint = '這台螢幕一拆箱就裂了，我想退貨。'

// 2. 定義回答格式，按 action 決定哪些欄位必填。
const requiredText = z.string().trim().min(1)
const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ticket'),
    orderId: requiredText,
    category: z.enum(['returns', 'shipping', 'warranty', 'other']),
    summary: requiredText,
  }),
  z.object({
    action: z.literal('clarify'),
    missingFields: z.array(z.enum(['orderId', 'issue'])).min(1),
    questionToUser: requiredText,
  }),
  z.object({
    action: z.literal('handoff'),
    reason: requiredText,
  }),
])

// 3. 寫下判斷規則，按順序決定下一步。
const instructions = [
  '整理客訴。要求修改或刪除既有工單、超出範圍、矛盾或無法辨識時，優先選 handoff。',
  '其餘案件缺訂單編號或問題描述時選 clarify，列出所有缺項並追問。',
  '資料完整才選 ticket，按客人的訴求分類。只照抄客人提供的訂單編號，不可猜測。',
].join('\n')

// 4. 把規則、客訴原話和回答格式一起送給模型。
const { result } = await withModel((model) =>
  generateText({
    model,
    instructions,
    prompt: complaint,
    output: Output.object({ schema }),
    maxRetries: 0,
  }),
)

// 5. 讀取並印出通過格式檢查的結果。
console.log(result.output)
