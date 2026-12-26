import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const serverPath = path.join(import.meta.dirname, 'mcp-server.ts')
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
})

const client = new Client({
  name: 'price-client',
  version: '0.1.0',
})

await client.connect(transport)
try {
  const { tools } = await client.listTools()
  console.log(tools.map((t) => t.name))

  const result = await client.callTool({
    name: 'get_price',
    arguments: { model: 'cloud-x' },
  })
  const first = Array.isArray(result.content) ? result.content[0] : undefined
  if (first && first.type === 'text') {
    console.log(first.text)
  }
} finally {
  await client.close()
}
