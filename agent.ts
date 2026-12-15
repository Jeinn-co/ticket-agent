import Anthropic from '@anthropic-ai/sdk'

const client = new Anthropic({
  baseURL: 'http://localhost:11434',
  apiKey: 'ollama',
})

const tickets: Record<string, string> = {
  'RENT-101': '租 5 天再延 3 天，應補 1760，系統卻算成 2400。',
}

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

const messages: Anthropic.MessageParam[] = [
  { role: 'user', content: '看 RENT-101，說明費用為什麼算錯，列出正確算式。' },
]

for (let step = 1; step <= 8; step++) {
  console.log(`\n[step ${step}] 呼叫 qwen3:8b 中（messages: ${messages.length}）...`)
  const stream = client.messages.stream({
    model: 'qwen3:8b',
    max_tokens: 8000,
    tools,
    messages,
  })
  stream.on('thinking', (t) => process.stdout.write(t))
  stream.on('text', (text) => process.stdout.write(text))
  const res = await stream.finalMessage()
  console.log(`\n[step ${step}] stop_reason: ${res.stop_reason}`)
  messages.push({ role: 'assistant', content: res.content })

  if (res.stop_reason !== 'tool_use') {
    console.log(`\n結束：${res.stop_reason}`)
    break
  }

  const results: Anthropic.ToolResultBlockParam[] = []
  for (const b of res.content) {
    if (b.type !== 'tool_use') continue
    console.log(`第 ${step} 步：${b.name}`, b.input)
    results.push({ type: 'tool_result', tool_use_id: b.id, content: runTool(b.name, b.input) })
  }
  messages.push({ role: 'user', content: results })
  if (step === 8) console.log('到 8 步上限，還沒做完')
}
