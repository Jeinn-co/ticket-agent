import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const PRICES: Record<string, number> = {
  'qwen3:8b': 0.0,
  'cloud-x': 0.25,
}

const server = new McpServer({
  name: 'price-lookup',
  version: '0.1.0',
})

server.registerTool(
  'get_price',
  {
    description: '查詢模型每百萬 input token 的價格（美元）。',
    inputSchema: {
      model: z.string().describe('模型名稱，例如 cloud-x'),
    },
  },
  ({ model }) => {
    const price = PRICES[model]
    const text =
      price === undefined
        ? `unknown model ${model}; known: ${Object.keys(PRICES).join(', ')}`
        : `${model}: $${price} / 1M input tokens`
    return { content: [{ type: 'text', text }] }
  },
)

await server.connect(new StdioServerTransport())
