import { generateText, streamText, tool, type ModelMessage } from 'ai'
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

const tools = {
  get_ticket: tool({
    description: '用工單編號讀取工單內容',
    inputSchema: z.object({ id: z.string().describe('例如 RENT-101') }),
  }),
  get_booking: tool({
    description: '用訂單編號讀取原租期天數與已付金額',
    inputSchema: z.object({ id: z.string().describe('例如 BK-501') }),
  }),
  get_pricing_rule: tool({
    description: '讀取目前的租金計價規則',
    inputSchema: z.object({}),
  }),
}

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

const messages: ModelMessage[] = [
  { role: 'user', content: '看 RENT-101，說明費用為什麼算錯，列出正確算式。' },
]

for (let step = 1; step <= 8; step++) {
  const { result } = await withModel(async (model) => {
    const options = {
      model,
      tools,
      messages,
      reasoning: MODEL_CONFIG.reasoning,
      maxRetries: MODEL_CONFIG.maxRetries,
    }

    if (!MODEL_CONFIG.stream) {
      const result = await generateText(options)
      process.stdout.write(result.text)
      return { toolCalls: result.toolCalls, responseMessages: result.responseMessages }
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
    return { toolCalls: await stream.toolCalls, responseMessages: await stream.responseMessages }
  })

  messages.push(...result.responseMessages)

  if (result.toolCalls.length === 0) {
    console.log('\n結束')
    break
  }

  // 參數不合 schema 的呼叫，SDK 已把錯誤結果放進 responseMessages。
  for (const call of result.toolCalls.filter((c) => !c.invalid)) {
    console.log(`第 ${step} 步：${call.toolName}`, call.input)
    messages.push({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          output: { type: 'text', value: runTool(call.toolName, call.input) },
        },
      ],
    })
  }
  if (step === 8) console.log('到 8 步上限，還沒做完')
}
