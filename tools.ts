import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Type, type FunctionCall, type FunctionDeclaration } from '@google/genai'

const ROOT = import.meta.dirname
const REPO_DIR = path.resolve(ROOT, 'repo')
const OUTBOX_DIR = path.resolve(ROOT, 'outbox')
const EDITABLE = new Set(['pricing.ts'])

export type ToolName = 'read_file' | 'edit_file' | 'run_tests' | 'open_pr'
export type AskHuman = (name: string, args: Record<string, unknown>) => Promise<boolean> | boolean

export const ALL_TOOLS: ReadonlySet<string> = new Set<ToolName>([
  'read_file',
  'edit_file',
  'run_tests',
  'open_pr',
])

export const codingTools: FunctionDeclaration[] = [
  {
    name: 'read_file',
    description: '讀 repo 裡的檔案。修改前一定要先讀。',
    parameters: {
      type: Type.OBJECT,
      properties: { path: { type: Type.STRING, description: '檔名，例如 pricing.ts' } },
      required: ['path'],
    },
  },
  {
    name: 'edit_file',
    description: '把檔案中的一段文字換成新的。',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: '檔名，例如 pricing.ts' },
        old: { type: Type.STRING, description: '要被換掉的原文，必須在檔案中只出現一次' },
        new: { type: Type.STRING, description: '新的內容' },
      },
      required: ['path', 'old', 'new'],
    },
  },
  {
    name: 'run_tests',
    description: '執行測試。動手前先跑一次重現問題，每次修改後再跑。',
  },
  {
    name: 'open_pr',
    description: '測試通過後開 PR。會先請人核准。',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'PR 標題' },
        body: { type: Type.STRING, description: '原因、改了什麼、測試結果' },
      },
      required: ['title', 'body'],
    },
  },
]

function repoFile(name: string): string {
  const filePath = path.resolve(REPO_DIR, name)
  const rel = path.relative(REPO_DIR, filePath)
  const insideRepo = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
  if (!insideRepo || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    const files = fs.existsSync(REPO_DIR)
      ? fs.readdirSync(REPO_DIR).filter((f) => f.endsWith('.ts')).sort()
      : []
    throw new Error(`找不到 ${name}。可用的檔案：${files.join(', ')}`)
  }
  return filePath
}

function readFile(filePath: string): string {
  return fs.readFileSync(repoFile(filePath), 'utf8')
}

function editFile(filePath: string, oldStr: string, newStr: string): string {
  if (!EDITABLE.has(filePath)) {
    throw new Error(`不能改 ${filePath}。可以改的檔案：${[...EDITABLE].join(', ')}`)
  }
  const target = repoFile(filePath)
  const text = fs.readFileSync(target, 'utf8')
  const count = oldStr === '' ? 0 : text.split(oldStr).length - 1
  if (count !== 1) {
    throw new Error(`old 要剛好出現 1 次，目前 ${count} 次。先用 read_file 看最新內容`)
  }
  fs.writeFileSync(target, text.replace(oldStr, () => newStr), 'utf8')
  return `已修改 ${filePath}`
}

export function runTestsRaw(): { passed: boolean; output: string } {
  const done = spawnSync(process.execPath, ['--test'], {
    cwd: REPO_DIR,
    encoding: 'utf8',
    timeout: 30_000,
  })
  if (done.error) throw done.error
  const output = ((done.stdout ?? '') + (done.stderr ?? '')).slice(-3000)
  return { passed: done.status === 0, output }
}

function runTests(): string {
  const { passed, output } = runTestsRaw()
  return (passed ? 'PASS\n' : 'FAIL\n') + output
}

function openPr(ticketId: string, title: string, body: string): string {
  fs.mkdirSync(OUTBOX_DIR, { recursive: true })
  const prPath = path.join(OUTBOX_DIR, `${ticketId}.json`)
  try {
    fs.writeFileSync(prPath, JSON.stringify({ title, body }, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
    })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      return `${ticketId} 已經開過 PR，沿用原本那一個`
    }
    throw err
  }
  return `已開 PR：${title}`
}

function strArg(args: Record<string, unknown>, key: string): string {
  const val = args[key]
  if (typeof val !== 'string') throw new Error(`缺少字串參數 ${key}`)
  return val
}

export type ExecuteResult = {
  output: string
  isError: boolean
  response: { output: string } | { error: string }
}

export async function execute(
  call: FunctionCall,
  opts: { ticketId: string; allowed?: ReadonlySet<string>; ask?: AskHuman },
): Promise<ExecuteResult> {
  const name = call.name ?? ''
  const allowed = opts.allowed ?? ALL_TOOLS
  if (!allowed.has(name)) {
    const msg = `不允許使用 ${name}`
    return { output: msg, isError: true, response: { error: msg } }
  }

  const args = (call.args ?? {}) as Record<string, unknown>

  try {
    let output: string
    if (name === 'read_file') {
      output = readFile(strArg(args, 'path'))
    } else if (name === 'edit_file') {
      output = editFile(strArg(args, 'path'), strArg(args, 'old'), strArg(args, 'new'))
    } else if (name === 'run_tests') {
      output = runTests()
    } else if (name === 'open_pr') {
      if (!runTestsRaw().passed) {
        const msg = '測試沒過，不能開 PR。先修到 run_tests 回 PASS'
        return { output: msg, isError: true, response: { error: msg } }
      }
      if (opts.ask && !(await opts.ask(name, args))) {
        const msg = '人拒絕了這次操作。不要重試，回報目前狀態後結束'
        return { output: msg, isError: true, response: { error: msg } }
      }
      output = openPr(opts.ticketId, strArg(args, 'title'), strArg(args, 'body'))
    } else {
      const msg = `沒有這個工具：${name}`
      return { output: msg, isError: true, response: { error: msg } }
    }
    return { output, isError: false, response: { output } }
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    return { output: msg, isError: true, response: { error: msg } }
  }
}
