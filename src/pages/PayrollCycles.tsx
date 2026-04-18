import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { rocLabel, buildPaycheckStub } from '../utils'
import type { Employee, FieldDefinition, PayrollCycle } from '../types'

function toCycle(row: Record<string, unknown>): PayrollCycle {
  return {
    id: row.id as string,
    label: row.label as string,
    year: row.year as number,
    month: row.month as number,
    status: row.status as PayrollCycle['status'],
    defaultDays: (row.default_days as string) ?? undefined,
    defaultLeave: (row.default_leave as string) ?? undefined,
    paychecks: (row.paychecks as PayrollCycle['paychecks']) ?? [],
  }
}

function toEmployee(row: Record<string, unknown>): Employee {
  return {
    id: row.id as string,
    name: row.name as string,
    isActive: row.is_active as boolean,
    terminationDate: (row.termination_date as string) ?? undefined,
    laborInsurance: Number(row.labor_insurance),
    healthInsurance: Number(row.health_insurance),
    compensationType: (row.compensation_type as Employee['compensationType']) ?? 'standard',
    dailyBasePay: row.daily_base_pay != null ? Number(row.daily_base_pay) : undefined,
    dailyWorkSubsidy: row.daily_work_subsidy != null ? Number(row.daily_work_subsidy) : undefined,
    standardFields: (row.standard_fields as Employee['standardFields']) ?? [],
  }
}

function toFieldDef(row: Record<string, unknown>): FieldDefinition {
  return {
    id: row.id as string,
    name: row.name as string,
    type: row.type as FieldDefinition['type'],
    isDefault: row.is_default as boolean,
    isItemizable: row.is_itemizable as boolean,
    defaultValue: row.default_value as number | undefined,
  }
}

export default function PayrollCycles() {
  const navigate = useNavigate()
  const [cycles, setCycles] = useState<PayrollCycle[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)

  // Default to previous month (payroll is entered for last month)
  const prevMonth = new Date()
  prevMonth.setMonth(prevMonth.getMonth() - 1)
  const [formYear, setFormYear] = useState(prevMonth.getFullYear() - 1911)
  const [formMonth, setFormMonth] = useState(prevMonth.getMonth() + 1)
  const [formDays, setFormDays] = useState('')
  const [formLeave, setFormLeave] = useState('')
  const [formSource, setFormSource] = useState<'default' | 'previous'>('default')
  const [creating, setCreating] = useState(false)
  const [calendarLoading, setCalendarLoading] = useState(false)

  // Auto-fill 日數/休假 from Taiwan official calendar when year/month changes
  useEffect(() => {
    if (!showModal) return
    const adYear = formYear + 1911
    setCalendarLoading(true)
    fetch(`https://cdn.jsdelivr.net/gh/ruyut/TaiwanCalendar/data/${adYear}.json`)
      .then(res => res.ok ? res.json() : null)
      .then((data: { date: string; isHoliday: boolean }[] | null) => {
        if (!data) {
          // Fallback: count weekends as holidays
          fallbackCalc(adYear, formMonth)
          return
        }
        const monthStr = formMonth.toString().padStart(2, '0')
        const prefix = `${adYear}${monthStr}`
        const monthDays = data.filter(d => d.date.startsWith(prefix))
        if (monthDays.length === 0) {
          fallbackCalc(adYear, formMonth)
          return
        }
        const holidays = monthDays.filter(d => d.isHoliday).length
        const workDays = monthDays.length - holidays
        setFormDays(workDays.toString())
        setFormLeave(holidays.toString())
      })
      .catch(() => fallbackCalc(adYear, formMonth))
      .finally(() => setCalendarLoading(false))

    function fallbackCalc(year: number, month: number) {
      const totalDays = new Date(year, month, 0).getDate()
      let weekends = 0
      for (let d = 1; d <= totalDays; d++) {
        const dow = new Date(year, month - 1, d).getDay()
        if (dow === 0 || dow === 6) weekends++
      }
      setFormDays((totalDays - weekends).toString())
      setFormLeave(weekends.toString())
    }
  }, [formYear, formMonth, showModal])

  // Check if there's an approved cycle for the month before the selected month
  const prevCycleMonth = formMonth === 1 ? 12 : formMonth - 1
  const prevCycleYear = formMonth === 1 ? formYear - 1 : formYear
  const approvedPrevCycle = cycles.find(
    c => c.year === prevCycleYear && c.month === prevCycleMonth && c.status === 'approved'
  )

  useEffect(() => { loadCycles() }, [])

  async function loadCycles() {
    const { data } = await supabase
      .from('payroll_cycles')
      .select('*')
      .order('year', { ascending: false })
      .order('month', { ascending: false })
    setCycles((data ?? []).map(toCycle))
    setLoading(false)
  }

  async function handleCreate() {
    setCreating(true)

    const [{ data: empData }, { data: fdData }] = await Promise.all([
      supabase.from('employees').select('*'),
      supabase.from('field_definitions').select('*'),
    ])

    const allEmps = (empData ?? []).map(toEmployee)
    // Include employees who were active during this payroll month
    // An employee is included if: active, OR terminated during/after this month
    const adYear = formYear + 1911
    const monthStart = `${adYear}-${String(formMonth).padStart(2, '0')}-01`
    const employees = allEmps.filter(emp => {
      if (emp.isActive) return true
      if (!emp.terminationDate) return false
      return emp.terminationDate >= monthStart
    })
    const fieldDefs = (fdData ?? []).map(toFieldDef)
    const label = rocLabel(formYear, formMonth)
    const defaults = { days: formDays || undefined, leave: formLeave || undefined }
    const attDefs = fieldDefs.filter(f => f.type === 'attendance')

    let paychecks: PayrollCycle['paychecks']

    if (formSource === 'previous' && approvedPrevCycle) {
      // Reuse earnings/deductions from previous month, fresh attendance
      const prevByEmpId = new Map(approvedPrevCycle.paychecks.map(p => [p.employeeId, p]))

      paychecks = employees.map(emp => {
        const prev = prevByEmpId.get(emp.id)
        if (!prev) {
          // New employee not in previous cycle — use defaults
          return buildPaycheckStub(emp, fieldDefs, defaults)
        }

        // Fresh attendance fields (not copied from previous)
        const attendanceFields = attDefs.map(def => {
          const defaultText = (def.name === '日數' && defaults.days) ? defaults.days
            : (def.name === '休假' && defaults.leave) ? defaults.leave : ''
          return {
            fieldDefinitionId: def.id,
            label: def.name,
            isItemized: false as const,
            items: [] as { label?: string; amount: number }[],
            value: 0,
            numericDays: parseFloat(defaultText) || 0,
            numericHours: 0,
            textValue: defaultText,
          }
        })

        // Copy earnings from previous (excluding auto-calculated, those get recalculated)
        const earnings = prev.earnings.filter(e => !e.isAutoCalculated).map(e => ({ ...e }))
        // For daily employees, add auto-calculated entries
        if (emp.compensationType === 'daily') {
          earnings.unshift(
            { fieldDefinitionId: 'auto-daily-base', label: '底薪', isItemized: false, items: [], value: 0, isAutoCalculated: true, formulaDisplay: '' },
            { fieldDefinitionId: 'auto-daily-subsidy', label: '工作補助', isItemized: false, items: [], value: 0, isAutoCalculated: true, formulaDisplay: '' },
          )
        }

        // Copy deductions from previous (excluding auto-calculated)
        const deductions = prev.deductions.filter(d => !d.isAutoCalculated).map(d => ({ ...d }))

        const grossEarnings = earnings.reduce((s, e) => s + e.value, 0)
        const totalDeductions = deductions.reduce((s, d) => s + d.value, 0)

        return {
          id: crypto.randomUUID(),
          employeeId: emp.id,
          attendanceFields,
          earnings,
          deductions,
          computed: { grossEarnings, totalDeductions, netPay: grossEarnings - totalDeductions },
        }
      })
    } else {
      paychecks = employees.map(emp => buildPaycheckStub(emp, fieldDefs, defaults))
    }

    // The attendance defaults are already baked into the paychecks via buildPaycheckStub.
    // The default_days/default_leave columns are optional (require migration 002).
    const insertRow: Record<string, unknown> = {
      label, year: formYear, month: formMonth, status: 'draft', paychecks,
    }
    if (formDays) insertRow.default_days = formDays
    if (formLeave) insertRow.default_leave = formLeave

    const { data, error } = await supabase
      .from('payroll_cycles')
      .insert(insertRow)
      .select()
      .single()

    setCreating(false)
    setShowModal(false)

    if (error) {
      alert('建立失敗：' + error.message)
      return
    }

    if (data) {
      navigate(`/payroll/${data.id}`)
    }
  }

  function completionText(cycle: PayrollCycle) {
    const total = cycle.paychecks.length
    const filled = cycle.paychecks.filter(p => p.computed.grossEarnings > 0).length
    return `${filled}/${total} 已填寫`
  }

  return (
    <div className="p-[32px]">
      <div className="flex items-center justify-between mb-[24px]">
        <h1 className="text-[22px] font-semibold text-gray-900">薪資週期</h1>
        <button
          onClick={() => setShowModal(true)}
          className="bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium px-[16px] py-[8px] rounded-[6px] transition-colors"
        >
          ＋ 新增週期
        </button>
      </div>

      {loading ? (
        <p className="text-[14px] text-gray-400">載入中…</p>
      ) : cycles.length === 0 ? (
        <p className="text-[14px] text-gray-400">尚無薪資週期，請建立第一個週期。</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-[8px] overflow-hidden max-w-[700px]">
          {cycles.map((cycle, i) => (
            <button
              key={cycle.id}
              onClick={() => navigate(`/payroll/${cycle.id}`)}
              className={`w-full flex items-center justify-between px-[20px] py-[14px] hover:bg-gray-50 transition-colors ${i < cycles.length - 1 ? 'border-b border-gray-100' : ''}`}
            >
              <div className="flex items-center gap-[12px]">
                <span className="text-[15px] font-medium text-gray-800">{cycle.label}</span>
                <span className={`text-[11px] font-medium px-[7px] py-[2px] rounded-full ${
                  cycle.status === 'approved' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'
                }`}>
                  {cycle.status === 'approved' ? '已核准' : '草稿'}
                </span>
              </div>
              <span className="text-[13px] text-gray-400">{completionText(cycle)}</span>
            </button>
          ))}
        </div>
      )}

      {/* New cycle modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-[10px] shadow-xl w-[400px] max-h-[90vh] overflow-y-auto p-[28px]">
            <h2 className="text-[16px] font-semibold text-gray-900 mb-[20px]">新增薪資週期</h2>

            <div className="flex flex-col gap-[16px]">
              <div className="flex gap-[12px]">
                <div className="flex flex-col gap-[6px] flex-1">
                  <label className="text-[13px] font-medium text-gray-700">民國年</label>
                  <input
                    type="number"
                    value={formYear}
                    onChange={e => setFormYear(Number(e.target.value))}
                    className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div className="flex flex-col gap-[6px] flex-1">
                  <label className="text-[13px] font-medium text-gray-700">月份</label>
                  <select
                    value={formMonth}
                    onChange={e => setFormMonth(Number(e.target.value))}
                    className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 bg-white w-full"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                      <option key={m} value={m}>{m}月</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex gap-[12px]">
                <div className="flex flex-col gap-[6px] flex-1 min-w-0">
                  <label className="text-[13px] font-medium text-gray-700">日數（工作天）</label>
                  <input
                    type="text"
                    value={formDays}
                    onChange={e => setFormDays(e.target.value)}
                    placeholder="例：22"
                    className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-full"
                  />
                </div>
                <div className="flex flex-col gap-[6px] flex-1 min-w-0">
                  <label className="text-[13px] font-medium text-gray-700">休假（例假）</label>
                  <input
                    type="text"
                    value={formLeave}
                    onChange={e => setFormLeave(e.target.value)}
                    placeholder="例：8"
                    className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-full"
                  />
                </div>
              </div>
              <p className="text-[12px] text-gray-400 leading-relaxed">
                {calendarLoading ? '正在查詢行事曆…' : '已依據政府行事曆自動計算，可自行修改。'}
              </p>

              {approvedPrevCycle && (
                <div className="flex flex-col gap-[8px]">
                  <label className="text-[13px] font-medium text-gray-700">薪資資料來源</label>
                  <div className="flex flex-col gap-[6px]">
                    <label className="flex items-center gap-[8px] cursor-pointer">
                      <input
                        type="radio"
                        name="source"
                        checked={formSource === 'default'}
                        onChange={() => setFormSource('default')}
                        className="accent-blue-600"
                      />
                      <span className="text-[13px] text-gray-700">使用員工預設資料</span>
                    </label>
                    <label className="flex items-center gap-[8px] cursor-pointer">
                      <input
                        type="radio"
                        name="source"
                        checked={formSource === 'previous'}
                        onChange={() => setFormSource('previous')}
                        className="accent-blue-600"
                      />
                      <span className="text-[13px] text-gray-700">
                        沿用上月薪資（{approvedPrevCycle.label}）
                      </span>
                    </label>
                  </div>
                  <p className="text-[12px] text-gray-400 leading-relaxed">
                    沿用上月會複製應領與應扣項目及金額，出勤紀錄不會複製。
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-[10px] mt-[24px]">
              <button
                onClick={() => setShowModal(false)}
                className="text-[14px] text-gray-600 hover:text-gray-800 px-[14px] py-[8px] rounded-[6px] hover:bg-gray-100"
              >
                取消
              </button>
              <button
                onClick={handleCreate}
                disabled={creating}
                className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-[14px] font-medium px-[16px] py-[8px] rounded-[6px] transition-colors"
              >
                {creating ? '建立中…' : '建立'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
