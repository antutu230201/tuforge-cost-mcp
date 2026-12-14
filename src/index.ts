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
import { PRICES, estimateCost, estimateNightCost, formatMinutes, isNightDiscount, nextDiscountChange } from './pricing.js'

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
  // 单行损坏（写入中断等）只跳过该行，不要让整个汇总/建议崩掉
  const records: UsageRecord[] = []
  for (const line of readFileSync(LOG_FILE, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      records.push(JSON.parse(line) as UsageRecord)
    } catch {
      continue
    }
  }
  return records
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
      const change = nextDiscountChange(p, now)!
      const tail = change.active
        ? `✅ 折扣生效中，还剩 ${formatMinutes(change.minutesUntilChange)}（${change.changeHour}:00 结束）`
        : `❌ 未生效，${formatMinutes(change.minutesUntilChange)}后（${change.changeHour}:00）开始`
      return `${p.provider} ${p.model}：夜间 ${p.night.startHour}:00-${p.night.endHour}:00 ${p.night.rate * 10} 折，当前${tail}`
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
    input_tokens: z.number().nonnegative().describe('预估输入 token 数'),
    output_tokens: z.number().nonnegative().describe('预估输出 token 数'),
    cache_hit_tokens: z.number().nonnegative().optional().describe('缓存命中 token 数，默认 0')
  },
  async ({ input_tokens, output_tokens, cache_hit_tokens }) => {
    const rows = PRICES.map((p) => {
      const cost = estimateCost(p, input_tokens, output_tokens, cache_hit_tokens ?? 0)
      const nightCost = estimateNightCost(p, input_tokens, output_tokens, cache_hit_tokens ?? 0)
      // 还没到夜间时把「等夜间能省多少」一并算出来，方便决定排队还是立刻跑
      const waitHint =
        p.night && !isNightDiscount(p) && nightCost < cost
          ? `；等 ${p.night.startHour}:00 夜间约 ¥${nightCost.toFixed(4)}（省 ${Math.round((1 - nightCost / cost) * 100)}%）`
          : ''
      return {
        label: `${p.provider} ${p.model}${isNightDiscount(p) ? '（夜间折扣中）' : ''}`,
        cost,
        waitHint,
        note: p.note
      }
    }).sort((a, b) => a.cost - b.cost)
    const text = rows
      .map((r, i) => `${i === 0 ? '🏆 ' : ''}${r.label}：约 ¥${r.cost.toFixed(4)}${r.waitHint}${r.cost === 0 && r.note ? `（${r.note}）` : ''}`)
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
    input_tokens: z.number().nonnegative(),
    output_tokens: z.number().nonnegative(),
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
    const warn = price
      ? ''
      : '。⚠️ 价格表里没有这个服务商/模型，费用按 ¥0 记录，汇总会偏低；请核对名称或更新 src/pricing.ts'
    return {
      content: [{ type: 'text', text: `已记录：${provider} ${model}，约 ¥${cost.toFixed(4)}${warn}` }]
    }
  }
)

server.tool(
  'get_usage_summary',
  '查看最近 N 天的用量汇总：总费用、按服务商分组、任务数',
  { days: z.number().positive().max(365).optional().describe('天数，默认 7') },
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
    const lines = [...byProvider.entries()]
      .sort((a, b) => b[1].cost - a[1].cost)
      .map(([p, v]) => `${p}：${v.count} 次任务，约 ¥${v.cost.toFixed(2)}`)
    const totalTokens = records.reduce((s, r) => s + r.inputTokens + r.outputTokens, 0)
    const spanDays = days ?? 7
    const dailyAvg = total / spanDays
    return {
      content: [
        {
          type: 'text',
          text:
            `最近 ${spanDays} 天：${records.length} 次任务，总费用约 ¥${total.toFixed(2)}，` +
            `共 ${(totalTokens / 1_000_000).toFixed(2)}M tokens\n${lines.join('\n')}\n` +
            `日均约 ¥${dailyAvg.toFixed(2)}，照此速度 30 天约 ¥${(dailyAvg * 30).toFixed(2)}`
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
      const soonestEnd = Math.min(...discounted.map((p) => nextDiscountChange(p, now)!.minutesUntilChange))
      advice.push(
        `现在是夜间折扣时段，${discounted.map((p) => `${p.provider} ${p.night!.rate * 10} 折`).join('、')}，适合跑大任务（折扣最快 ${formatMinutes(soonestEnd)}后结束）。`
      )
    } else if (hour >= 20 && hour < 22) {
      const wait = Math.min(
        ...PRICES.filter((p) => p.night).map((p) => nextDiscountChange(p, now)!.minutesUntilChange)
      )
      advice.push(`再过 ${formatMinutes(wait)}（22:00）进入夜间折扣，大任务可以等到那时跑，百炼五折、千帆两折。`)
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
