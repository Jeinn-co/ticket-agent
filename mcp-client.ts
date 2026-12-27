import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

// 公開唯讀展示端點（無驗證）；若遠端日後加入寫入工具或外部付費 API，須補 OAuth / Bearer Token 與 rate limit。
const REMOTE_URL = 'https://mcp.jeinn.co/mcp'
const mode = process.argv[2] ?? 'remote'
const model = process.argv[3] ?? (mode === 'local' ? 'cloud-x' : 'GPT-6.2 Sol')

const transport =
  mode === 'local'
    ? new StdioClientTransport({
        command: process.execPath,
        args: [path.join(import.meta.dirname, 'mcp-server.ts')],
      })
    : new StreamableHTTPClientTransport(new URL(mode === 'remote' ? REMOTE_URL : mode))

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
    arguments: { model },
  })
  const first = Array.isArray(result.content) ? result.content[0] : undefined
  if (first && first.type === 'text') {
    console.log(first.text)
  }
} finally {
  await client.close()
}
