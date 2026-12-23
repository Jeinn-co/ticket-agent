import { ToolLoopAgent, isStepCount, tool } from 'ai'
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

const { result } = await withModel((model) => {
  const agent = new ToolLoopAgent({
    model,
    reasoning: MODEL_CONFIG.reasoning,
    maxRetries: MODEL_CONFIG.maxRetries,
    stopWhen: isStepCount(8),
    tools: {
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
    },
  })

  return agent.generate({
    prompt: '看 RENT-101，說明費用為什麼算錯，列出正確算式。',
  })
})

console.log(result.text)
