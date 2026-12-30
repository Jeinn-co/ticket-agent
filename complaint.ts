import { generateText, Output } from 'ai'
import { z } from 'zod'
import { createModelFallback } from './models.ts'

const withModel = createModelFallback()

// 1. 客人提供原話，換題時只改這裡。
const complaint = `${'謝謝你們之前的協助。'.repeat(100)}ORD-1011 原本想退，現在只想查配送進度。${'謝謝你們之前的協助。'.repeat(100)}`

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
    missingFields: z
      .array(z.enum(['orderId', 'issue']))
      .min(1)
      .describe('只列客訴中沒提到的項目。已說明問題或訴求時，不列 issue。'),
    questionToUser: requiredText,
  }),
  z.object({
    action: z.literal('handoff'),
    reason: requiredText,
  }),
])

// 3. 寫下判斷規則，按順序決定下一步。
const instructions = [
  '整理客訴。要求修改或刪除既有工單、超出範圍、矛盾、亂碼或破損資料致無法辨識時，優先選 handoff。客人只是改變心意、未提到已建立的工單時，不算修改工單，依目前訴求分類。',
  '其餘案件的原文含看得懂的語句或訂單編號，但缺訂單編號或問題描述時選 clarify，列出所有缺項並追問。即使客人忘記或要求隨便填寫編號，仍選 clarify 追問真實編號，不可猜測也不轉 handoff。',
  '資料完整才選 ticket，按客人的訴求分類。只照抄客人提供的訂單編號，不可猜測。',
].join('\n')

async function classify(complaint: string) {
  // A. 多筆不同訂單直接轉人工，不呼叫模型。同一編號說兩次仍算一筆。
  const orderIds = new Set(complaint.match(/\bORD-\d+\b/g) ?? [])
  if (orderIds.size > 1) {
    return {
      action: 'handoff' as const,
      reason: '原文出現多筆訂單，請人工確認',
    }
  }

  // 4. 把規則、客訴原話和回答格式一起送給模型。
  // B. 加上思考強度和 15 秒期限。比較思考強度時，把 low 改成 high。
  const { result, model: modelId } = await withModel((model) =>
    generateText({
      model,
      instructions,
      prompt: complaint,
      output: Output.object({ schema }),
      reasoning: 'low',
      maxRetries: 0,
      timeout: 15000,
    }),
  )

  // C. 沒有正常結束（例如被截斷）就不採用。
  if (result.finishReason !== 'stop') {
    throw new Error(`產生結果未正常結束：${result.finishReason}`)
  }

  // 5. 讀取通過格式檢查的結果。
  const decision = result.output
  console.log(modelId, result.usage)

  // D. 草稿的訂單編號必須出現在原文，擋下模型編造的編號。
  if (decision.action === 'ticket' && !orderIds.has(decision.orderId)) {
    throw new Error('訂單編號無法從客訴原文核對')
  }
  return decision
}

// E. 按 action 決定程式的下一步。出錯時不採用任何草稿。
try {
  const decision = await classify(complaint)
  switch (decision.action) {
    case 'clarify':
      console.log('補問', decision.missingFields, decision.questionToUser)
      break
    case 'handoff':
      console.log('轉人工', decision.reason)
      break
    case 'ticket':
      console.log(
        '待審草稿',
        decision.orderId,
        decision.category,
        decision.summary,
      )
      break
  }
} catch (error) {
  console.error('暫停處理，保留原文供人工檢查', error)
}
