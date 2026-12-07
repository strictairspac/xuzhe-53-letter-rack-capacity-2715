import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { computeFare, reviseFare, seedFareTrip, validateFareInput } from '../domain/fare'
import { validateFields } from './validation'
import type { FareInput, FareMethod, FareTrip } from '../domain/fareTypes'
import type { Item, Parameters, Role, Snapshot, State } from './types'

function freshFareTrips(existing: FareTrip[] | undefined): FareTrip[] {
  if (existing && existing.length) return existing
  return [seedFareTrip()]
}

export function createWorkspace() {
  const stored = readState()
  let current: State = stored
    ? { ...stored, fareTrips: freshFareTrips(stored.fareTrips) }
    : { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', fareTrips: [seedFareTrip()] }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    updateFareTrip(tripId: string, input: FareInput) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const trip = current.fareTrips.find(row => row.id === tripId)
      if (!trip) return '这趟合车记录不存在。'
      if (trip.settlement) return '本趟已定分法，改价请走改价单；如需重算请先重置演示。'
      const error = validateFareInput(input)
      if (error) return error
      const fareTrips = current.fareTrips.map(row => row.id === tripId ? { ...row, input: { ...input } } : row)
      return commit({ ...current, fareTrips })
    },
    // 两人同时提交不同分法只认一笔：已有结算即拒绝，不覆盖。
    settleFare(tripId: string, method: FareMethod) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const trip = current.fareTrips.find(row => row.id === tripId)
      if (!trip) return '这趟合车记录不存在。'
      if (trip.settlement) return '本趟已定分法，只认一笔，不能再提交其它分法。'
      let result
      try {
        result = computeFare(trip.input, method)
      } catch (error) {
        return error instanceof Error ? error.message : '分法计算未完成。'
      }
      if (!result.reconciled) return '分摊合计对不上车票，请重新核对。'
      const settlement = { id: crypto.randomUUID(), tripId, at: new Date().toISOString(), method, input: { ...trip.input }, result }
      const fareTrips = current.fareTrips.map(row => row.id === tripId ? { ...row, settlement } : row)
      return commit({ ...current, fareTrips })
    },
    // 车行改价后按原分法只补退差额；同张改价单（ticketId）重试不重复收退。
    reviseFare(tripId: string, ticketId: string, newTotal: number) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const trip = current.fareTrips.find(row => row.id === tripId)
      if (!trip) return '这趟合车记录不存在。'
      if (!trip.settlement) return '请先确定一种分法，再登记改价单。'
      const ticket = ticketId.trim()
      if (!ticket) return '请填写改价单号。'
      if (!Number.isInteger(newTotal) || newTotal <= 0) return '改后合车价需为大于 0 的金额。'
      if (trip.revisions.some(row => row.ticketId === ticket)) return '同张改价单已处理，重试不重复收退。'
      let result
      try {
        result = reviseFare(trip.input, trip.settlement.method, newTotal)
      } catch (error) {
        return error instanceof Error ? error.message : '改价重算未完成。'
      }
      if (!result.reconciled) return '改价后分摊合计对不上新车票。'
      const revision = { id: crypto.randomUUID(), ticketId: ticket, at: new Date().toISOString(), newTotal, result }
      const fareTrips = current.fareTrips.map(row => row.id === tripId ? { ...row, revisions: [...row.revisions, revision] } : row)
      return commit({ ...current, fareTrips })
    },
    resetFareTrips() {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      return commit({ ...current, fareTrips: [seedFareTrip()] })
    },
  }
}

export const workspace = createWorkspace()
