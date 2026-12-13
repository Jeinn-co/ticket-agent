import Anthropic from '@anthropic-ai/sdk'

const client = new Anthropic()

const tickets: Record<string, string> = { 'RENT-101': '租 5 天再延 3 天，應補 1760，系統卻算成 2400。' }

const tools: Anthropic.Tool[] = [
  {
    name: 'get_ticket',
    description: '用工單編號讀取工單內容',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: '例如 RENT-101' } },
      required: ['id'],
    },
  },
  {
    name: 'get_pricing_rule',
    description: '讀取目前的租金計價規則',
    input_schema: { type: 'object', properties: {} },
  },
]

function runTool(name: string, input: unknown): string {
  if (name === 'get_ticket') {
    const { id } = input as { id: string }
    return tickets[id] ?? `找不到工單 ${id}`
  }
  if (name === 'get_pricing_rule') return '每天 800，滿 7 天整筆打 9 折。'
  return `沒有這個工具：${name}`
}

