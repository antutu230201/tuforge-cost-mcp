#!/usr/bin/env node
/**
 * TuForge 成本管家 — MCP 插件
 * 在 Claude Code / Codex / WorkBuddy / ZCode 等支持 MCP 的桌面 agent 里
 * 监控国内 Token Plan 成本：夜间折扣、费用估算、用量记录、省钱建议。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PRICES, estimateCost, isNightDiscount } from './pricing.js'

const DATA_DIR = join(homedir(), '.tuforge-cost')
const LOG_FILE = join(DATA_DIR, 'usage.jsonl')

interface UsageRecord {
  time: string
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  costYuan: number
  task?: string
}

function loadRecords(): UsageRecord[] {
  if (!existsSync(LOG_FILE)) return []
  return readFileSync(LOG_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as UsageRecord)
}

const server = new McpServer({ name: 'tuforge-cost', version: '0.1.0' })

server.tool(
  'get_discount_status',
  '查看当前各家国内 Token Plan 的夜间折扣状态，判断现在跑任务是否划算',
  {},
  async () => {
    const now = new Date()
    const lines = PRICES.map((p) => {
      if (!p.night) return `${p.provider} ${p.model}：无夜间折扣`
      const active = isNightDiscount(p, now)
      return `${p.provider} ${p.model}：夜间 ${p.night.startHour}:00-${p.night.endHour}:00 ${p.night.rate * 10} 折，当前${active ? '✅ 折扣生效中' : '❌ 未生效'}`
    })
    return {
      content: [
        {
          type: 'text',
          text: `当前时间 ${now.toLocaleString('zh-CN')}\n${lines.join('\n')}`
        }
      ]
    }
  }
)

server.tool(
  'estimate_cost',
  '估算一次任务在各家模型上的费用，推荐最划算的',
  {
    input_tokens: z.number().describe('预估输入 token 数'),
    output_tokens: z.number().describe('预估输出 token 数'),
    cache_hit_tokens: z.number().optional().describe('缓存命中 token 数，默认 0')
  },
  async ({ input_tokens, output_tokens, cache_hit_tokens }) => {
    const rows = PRICES.map((p) => ({
      label: `${p.provider} ${p.model}${isNightDiscount(p) ? '（夜间折扣中）' : ''}`,
      cost: estimateCost(p, input_tokens, output_tokens, cache_hit_tokens ?? 0)
    })).sort((a, b) => a.cost - b.cost)
    const text = rows
      .map((r, i) => `${i === 0 ? '🏆 ' : ''}${r.label}：约 ¥${r.cost.toFixed(4)}`)
      .join('\n')
    return { content: [{ type: 'text', text: `输入 ${input_tokens} / 输出 ${output_tokens} tokens 费用估算：\n${text}` }] }
  }
)

server.tool(
  'record_usage',
  '记录一次任务的实际用量和费用，用于后续统计',
  {
    provider: z.string().describe('服务商，如 阿里云百炼'),
    model: z.string(),
    input_tokens: z.number(),
    output_tokens: z.number(),
    task: z.string().optional().describe('任务简述')
  },
  async ({ provider, model, input_tokens, output_tokens, task }) => {
    const price = PRICES.find((p) => p.provider === provider && p.model === model)
    const cost = price ? estimateCost(price, input_tokens, output_tokens) : 0
    mkdirSync(DATA_DIR, { recursive: true })
    const record: UsageRecord = {
      time: new Date().toISOString(),
      provider,
      model,
      inputTokens: input_tokens,
      outputTokens: output_tokens,
      costYuan: Number(cost.toFixed(6)),
      task
    }
    appendFileSync(LOG_FILE, JSON.stringify(record) + '\n')
    return {
      content: [{ type: 'text', text: `已记录：${provider} ${model}，约 ¥${cost.toFixed(4)}` }]
    }
  }
)

server.tool(
  'get_usage_summary',
  '查看最近 N 天的用量汇总：总费用、按服务商分组、任务数',
  { days: z.number().optional().describe('天数，默认 7') },
  async ({ days }) => {
    const since = Date.now() - (days ?? 7) * 86_400_000
    const records = loadRecords().filter((r) => new Date(r.time).getTime() >= since)
    if (!records.length) {
      return { content: [{ type: 'text', text: `最近 ${days ?? 7} 天暂无记录。用 record_usage 记录每次任务用量后这里会有统计。` }] }
    }
    const total = records.reduce((s, r) => s + r.costYuan, 0)
    const byProvider = new Map<string, { cost: number; count: number }>()
    for (const r of records) {
      const cur = byProvider.get(r.provider) ?? { cost: 0, count: 0 }
      cur.cost += r.costYuan
      cur.count++
      byProvider.set(r.provider, cur)
    }
    const lines = [...byProvider.entries()].map(
      ([p, v]) => `${p}：${v.count} 次任务，约 ¥${v.cost.toFixed(2)}`
    )
    return {
      content: [
        {
          type: 'text',
          text: `最近 ${days ?? 7} 天：${records.length} 次任务，总费用约 ¥${total.toFixed(2)}\n${lines.join('\n')}`
        }
      ]
    }
  }
)

server.tool(
  'get_saving_advice',
  '根据当前时间和用量记录，给出省钱建议',
  {},
  async () => {
    const now = new Date()
    const hour = now.getHours()
    const advice: string[] = []
    const discounted = PRICES.filter((p) => isNightDiscount(p, now))
    if (discounted.length) {
      advice.push(
        `现在是夜间折扣时段，${discounted.map((p) => `${p.provider} ${p.night!.rate * 10} 折`).join('、')}，适合跑大任务。`
      )
    } else if (hour >= 20 && hour < 22) {
      advice.push('再过一会儿 22:00 进入夜间折扣，大任务可以等到那时跑，百炼五折、千帆两折。')
    } else {
      advice.push('当前无夜间折扣，小任务直接跑，大批量任务建议排到 22:00 后。')
    }
    const records = loadRecords()
    if (records.length >= 10) {
      const avg = records.reduce((s, r) => s + r.costYuan, 0) / records.length
      advice.push(`你平均每次任务约 ¥${avg.toFixed(3)}，共记录 ${records.length} 次。`)
    }
    advice.push('百炼 Token Plan 记得用带日期的模型 ID（如 deepseek-v4.1-flash-1017），否则可能错过夜间折扣。')
    return { content: [{ type: 'text', text: advice.join('\n') }] }
  }
)

const transport = new StdioServerTransport()
await server.connect(transport)
