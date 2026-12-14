// 价格/折扣逻辑单元测试：npm test（先构建 dist 再跑 node --test）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PRICES,
  estimateCost,
  estimateNightCost,
  formatMinutes,
  isNightDiscount,
  nextDiscountChange
} from '../dist/pricing.js'

const bailian = PRICES.find((p) => p.provider === '阿里云百炼')
const at = (h, m = 0) => new Date(2026, 11, 14, h, m)

test('夜间折扣跨午夜判断', () => {
  assert.equal(isNightDiscount(bailian, at(23)), true)
  assert.equal(isNightDiscount(bailian, at(3)), true)
  assert.equal(isNightDiscount(bailian, at(7, 59)), true)
  assert.equal(isNightDiscount(bailian, at(8)), false)
  assert.equal(isNightDiscount(bailian, at(12)), false)
  assert.equal(isNightDiscount(bailian, at(22)), true)
})

test('折扣倒计时：未生效算到开始，生效中算到结束', () => {
  assert.deepEqual(nextDiscountChange(bailian, at(20, 30)), {
    active: false,
    minutesUntilChange: 90,
    changeHour: 22
  })
  assert.deepEqual(nextDiscountChange(bailian, at(23)), {
    active: true,
    minutesUntilChange: 9 * 60,
    changeHour: 8
  })
  assert.deepEqual(nextDiscountChange(bailian, at(3)), {
    active: true,
    minutesUntilChange: 5 * 60,
    changeHour: 8
  })
  const noNight = PRICES.find((p) => !p.night)
  assert.equal(nextDiscountChange(noNight, at(12)), null)
})

test('费用估算：白天原价、夜间五折、等夜间价一致', () => {
  const day = estimateCost(bailian, 1_000_000, 1_000_000, 0, at(12))
  assert.equal(day, 2 + 8)
  const night = estimateCost(bailian, 1_000_000, 1_000_000, 0, at(23))
  assert.equal(night, 5)
  assert.equal(estimateNightCost(bailian, 1_000_000, 1_000_000), 5)
})

test('缓存命中超过输入时截断，负数按 0', () => {
  // 输入 100 万、缓存报 200 万：只按 100 万缓存价算，不多算
  const cost = estimateCost(bailian, 1_000_000, 0, 2_000_000, at(12))
  assert.equal(cost, 0.04)
  assert.equal(estimateCost(bailian, -100, -100, -100, at(12)), 0)
})

test('免费模型估算为 0 且带有效期备注', () => {
  const spark = PRICES.find((p) => p.model === 'spark-x2.6')
  assert.ok(spark)
  assert.equal(estimateCost(spark, 10_000_000, 10_000_000), 0)
  assert.match(spark.note, /2027-01-12/)
  const xing = PRICES.find((p) => p.model === 'xing4.1-preview')
  assert.ok(xing)
  assert.equal(estimateCost(xing, 10_000_000, 10_000_000), 0)
})

test('分钟格式化', () => {
  assert.equal(formatMinutes(45), '45 分钟')
  assert.equal(formatMinutes(60), '1 小时')
  assert.equal(formatMinutes(90), '1 小时 30 分钟')
})
