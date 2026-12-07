import { allocate } from './analysis'
import type { Allocation } from './analysis'
import type { FareInput, FareMethod, FareResult, FareTrip, ZoneKey, ZoneShare } from './fareTypes'
import type { Item, Parameters } from '../core/types'

/* ---------------- 金额工具：全程整数“分” ---------------- */

export const yuanToCents = (yuan: number) => Math.round(yuan * 100)
export const centsToYuan = (cents: number) => cents / 100
export const formatCents = (cents: number) => (cents / 100).toFixed(2)
export const formatYuan = (cents: number) => `${formatCents(cents)} 元`

export const ZONE_ORDER: ZoneKey[] = ['east', 'west']
export const ZONE_LABEL: Record<ZoneKey, string> = { east: '东巷', west: '西院' }
export const METHOD_LABEL: Record<FareMethod, string> = {
  equalRate: '等比例省（东巷主张）',
  equalSaving: '等额省（西院主张）',
}
export const METHOD_RULE: Record<FareMethod, string> = {
  equalRate: '两区按同一折扣率分摊合车价，各自省下的比例相同。',
  equalSaving: '合车省下的总额由两区平分，各自省下的钱一样多。',
}

/**
 * 最大余数法：把 totalCents（分）按 weights 比例分摊，结果为整数分且之和恒等于 totalCents。
 * 余数按小数部分从大到小补 1 分，平局时按数组顺序（东巷在前）。
 */
export function largestRemainder(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) return weights.map(() => 0)
  const raw = weights.map((w) => (totalCents * w) / sum)
  const parts = raw.map((r) => Math.floor(r))
  let leftover = totalCents - parts.reduce((a, b) => a + b, 0)
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  let k = 0
  while (leftover > 0 && order.length) {
    parts[order[k % order.length].i] += 1
    leftover -= 1
    k += 1
  }
  return parts
}

function soloOf(input: FareInput, zone: ZoneKey) {
  return zone === 'east' ? input.soloEast : input.soloWest
}
function lettersOf(input: FareInput, zone: ZoneKey) {
  return zone === 'east' ? input.lettersEast : input.lettersWest
}

/** 哪些目的区参与摊费：有实装信（借位照算）且有单叫价；留桌免摊。 */
export function eligibleZones(input: FareInput): ZoneKey[] {
  return ZONE_ORDER.filter((zone) => lettersOf(input, zone) > 0 && soloOf(input, zone) > 0)
}

export function validateFareInput(input: FareInput): string {
  for (const zone of ZONE_ORDER) {
    const solo = soloOf(input, zone)
    const letters = lettersOf(input, zone)
    if (!Number.isInteger(solo) || solo < 0) return `${ZONE_LABEL[zone]}单叫价需为不小于 0 的金额。`
    if (!Number.isInteger(letters) || letters < 0) return `${ZONE_LABEL[zone]}实装封数需为非负整数。`
  }
  if (!Number.isInteger(input.sharedTotal) || input.sharedTotal <= 0) return '合车实付需为大于 0 的金额。'
  if (!Number.isInteger(input.lettersHeld) || input.lettersHeld < 0) return '留桌封数需为非负整数。'
  const eligible = eligibleZones(input)
  if (!eligible.length) return '至少要有一个目的区实装信件并填写单叫价，才能摊费。'
  const soloSum = eligible.reduce((sum, zone) => sum + soloOf(input, zone), 0)
  if (input.sharedTotal > soloSum) return '合车实付不应超过参与摊费各区的单叫合计，否则无省下空间。'
  return ''
}

/**
 * 计算一趟合车的分摊。
 * - equalRate：按单叫价比例分摊合车价（最大余数法到分），两区省率相同。
 * - equalSaving：省下总额在参与区分摊（最大余数法平分到分），各省等额。
 * 只对有实装信的目的区摊费；留桌信不参与。
 */
export function computeFare(input: FareInput, method: FareMethod): FareResult {
  const error = validateFareInput(input)
  if (error) throw new Error(error)

  const eligible = eligibleZones(input)
  const soloByZone = (zone: ZoneKey) => soloOf(input, zone)
  const soloSum = eligible.reduce((sum, zone) => sum + soloByZone(zone), 0)
  const total = input.sharedTotal

  const pay: Record<ZoneKey, number> = { east: 0, west: 0 }

  if (method === 'equalRate') {
    const weights = eligible.map((zone) => soloByZone(zone))
    const parts = largestRemainder(total, weights)
    eligible.forEach((zone, i) => { pay[zone] = parts[i] })
  } else {
    const totalSaving = soloSum - total
    const savings = largestRemainder(totalSaving, eligible.map(() => 1))
    eligible.forEach((zone, i) => { pay[zone] = Math.max(0, soloByZone(zone) - savings[i]) })
  }

  const makeShare = (zone: ZoneKey): ZoneShare => {
    const solo = soloByZone(zone)
    const saving = solo - pay[zone]
    return {
      zone,
      label: ZONE_LABEL[zone],
      solo,
      letters: lettersOf(input, zone),
      pay: pay[zone],
      saving,
      savingRate: solo > 0 ? saving / solo : 0,
    }
  }

  const zones = { east: makeShare('east'), west: makeShare('west') }
  const payTotal = ZONE_ORDER.reduce((sum, zone) => sum + pay[zone], 0)

  return {
    method,
    methodLabel: METHOD_LABEL[method],
    sharedTotal: total,
    soloTotal: ZONE_ORDER.reduce((sum, zone) => sum + soloByZone(zone), 0),
    totalSaving: ZONE_ORDER.reduce((sum, zone) => sum + zones[zone].saving, 0),
    zones,
    payTotal,
    reconciled: payTotal === total,
  }
}

/** 车行改价：沿用原分法，按新合车价重算；差额由页面与原结果比对得出，只补退差额。 */
export function reviseFare(input: FareInput, method: FareMethod, newTotalCents: number): FareResult {
  return computeFare({ ...input, sharedTotal: newTotalCents }, method)
}

/** 按“签发时实装信的原目的区”聚合：借位照算（实装即计入原区），留桌免摊。 */
export function lettersByZone(allocation: Allocation): { east: number; west: number; held: number } {
  const tally = { east: 0, west: 0, held: 0 }
  for (const row of allocation.rows) {
    if (row.zone === '东巷') tally.east += row.delivered
    if (row.zone === '西院') tally.west += row.delivered
    if (row.zone === '东巷' || row.zone === '西院') tally.held += row.held
  }
  return tally
}

/** 从当前信件批/插袋记录跑一遍分配，回填车费输入里的实装与留桌封数。 */
export function buildLetterCounts(items: Item[], parameters: Parameters) {
  return lettersByZone(allocate(items, parameters))
}

/** 一趟当前演示数据：东巷单叫 8 元、西院单叫 4 元、合车实付 9 元。 */
export function seedFareTrip(): FareTrip {
  return {
    id: crypto.randomUUID(),
    name: '东巷—西院傍晚合车',
    input: {
      soloEast: yuanToCents(8),
      soloWest: yuanToCents(4),
      sharedTotal: yuanToCents(9),
      lettersEast: 9,
      lettersWest: 9,
      lettersHeld: 0,
    },
    revisions: [],
  }
}
