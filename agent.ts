import { generateText, isStepCount, streamText, tool, type ModelMessage, type StepResult } from 'ai'
import { z } from 'zod'
import { MODEL_CONFIG } from './models.config.ts'
import { createModelFallback } from './models.ts'

const withModel = createModelFallback()

const tickets: Record<string, string> = {
  'RENT-101': '訂單 BK-501 延 3 天，應補 1760，系統卻算成 2400。',
}

const bookings: Record<string, string> = {
  'BK-501': '原租期 5 天，已付 4000。',
}

// 第二版：在同一處定義工具與執行函式
const tools = {
  get_ticket: tool({
    description: '用工單編號讀取工單內容',
    inputSchema: z.object({ id: z.string().describe('例如 RENT-101') }),
    execute: async ({ id }) => tickets[id] ?? `找不到工單 ${id}`,
  }),
  get_booking: tool({
    description: '用訂單編號讀取原租期天數與已付金額',
    inputSchema: z.object({ id: z.string().describe('例如 BK-501') }),
    execute: async ({ id }) => bookings[id] ?? `找不到訂單 ${id}`,
  }),
  get_pricing_rule: tool({
    description: '讀取目前的租金計價規則',
    inputSchema: z.object({}),
    execute: async () => '每天 800，滿 7 天整筆打 9 折。',
  }),
}

/* 第一版：逐一比對工具名稱
function runTool(name: string, input: unknown): string {
  if (name === 'get_ticket') {
    const { id } = input as { id: string }
    return tickets[id] ?? `找不到工單 ${id}`
  }
  if (name === 'get_booking') {
    const { id } = input as { id: string }
    return bookings[id] ?? `找不到訂單 ${id}`
  }
  if (name === 'get_pricing_rule') return '每天 800，滿 7 天整筆打 9 折。'
  return `沒有這個工具：${name}`
}
*/

const messages: ModelMessage[] = [
  { role: 'user', content: '看 RENT-101，說明費用為什麼算錯，列出正確算式。' },
]

const { result: stoppedBy } = await withModel(async (model) => {
  const options = {
    model,
    tools,
    messages,
    stopWhen: isStepCount(8),
    reasoning: MODEL_CONFIG.reasoning,
    maxRetries: MODEL_CONFIG.maxRetries,
    onStepEnd: (step: StepResult<typeof tools>) => {
      if (!MODEL_CONFIG.stream) process.stdout.write(step.text)
      for (const call of step.toolCalls.filter((c) => !c.invalid)) {
        console.log(`第 ${step.stepNumber + 1} 步：${call.toolName}`, call.input)
      }
    },
  }

  if (!MODEL_CONFIG.stream) {
    const result = await generateText(options)
    return result.stoppedBy
  }

  // streamText 透過 onError 回報 API 錯誤，交回 withModel 才能降級。
  let failure: unknown
  const stream = streamText({
    ...options,
    onError: ({ error }) => {
      failure = error
    },
  })
  for await (const text of stream.textStream) process.stdout.write(text)
  if (failure) throw failure
  return await stream.stoppedBy
})

console.log(stoppedBy === 'stop-condition' ? '到 8 步上限，還沒做完' : '\n結束')
