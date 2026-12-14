import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type Part,
} from '@google/genai'

const ai = new GoogleGenAI()

const tickets: Record<string, string> = {
  'RENT-101': '租 5 天再延 3 天，應補 1760，系統卻算成 2400。',
}

const functionDeclarations: FunctionDeclaration[] = [
  {
    name: 'get_ticket',
    description: '用工單編號讀取工單內容',
    parameters: {
      type: Type.OBJECT,
      properties: { id: { type: Type.STRING, description: '例如 RENT-101' } },
      required: ['id'],
    },
  },
  {
    name: 'get_pricing_rule',
    description: '讀取目前的租金計價規則',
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

const contents: Content[] = [
  {
    role: 'user',
    parts: [{ text: '看 RENT-101，說明費用為什麼算錯，列出正確算式。' }],
  },
]

for (let step = 1; step <= 8; step++) {
  const stream = await ai.models.generateContentStream({
    model: 'gemini-3.8-flash',
    contents,
    config: { tools: [{ functionDeclarations }] },
  })

  const modelParts: Part[] = []
  const calls: FunctionCall[] = []

  for await (const chunk of stream) {
    for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
      modelParts.push(part)
      if (part.text && !part.thought) process.stdout.write(part.text)
      if (part.functionCall) calls.push(part.functionCall)
    }
  }

  contents.push({ role: 'model', parts: modelParts })

  if (calls.length === 0) {
    console.log('\n結束')
    break
  }

  const results: Part[] = calls.map((call) => {
    console.log(`第 ${step} 步：${call.name}`, call.args)
    const output = runTool(call.name ?? '', call.args)
    return {
      functionResponse: {
        id: call.id,
        name: call.name,
        response: { output },
      },
    }
  })

  contents.push({ role: 'user', parts: results })
  if (step === 8) console.log('到 8 步上限，還沒做完')
}
