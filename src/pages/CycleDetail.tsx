import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { buildPaycheckStub, getAttDays, recalculatePaycheck } from '../utils'
import type { Employee, FieldDefinition, Paycheck, PayrollCycle } from '../types'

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
  }
}

export default function CycleDetail() {
  const { cycleId } = useParams<{ cycleId: string }>()
  const navigate = useNavigate()
  const [cycle, setCycle] = useState<PayrollCycle | null>(null)
  const [employees, setEmployees] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [printMode, setPrintMode] = useState<'payslips' | 'transfer' | 'review' | null>(null)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [editDays, setEditDays] = useState('')
  const [editLeave, setEditLeave] = useState('')

  useEffect(() => { loadData() }, [cycleId])

  useEffect(() => {
    if (!printMode) return
    const t = setTimeout(() => {
      window.print()
      setPrintMode(null)
    }, 100)
    return () => clearTimeout(t)
  }, [printMode])

  async function loadData() {
    const [{ data: cycleData }, { data: empData }, { data: fdData }] = await Promise.all([
      supabase.from('payroll_cycles').select('*').eq('id', cycleId).single(),
      supabase.from('employees').select('*'),
      supabase.from('field_definitions').select('*'),
    ])

    const emps = (empData ?? []).map(toEmployee)
    const defs = (fdData ?? []).map(toFieldDef)
    setEmployees(emps)

    if (cycleData) {
      const cy = toCycle(cycleData)
      setEditDays(cy.defaultDays ?? '')
      setEditLeave(cy.defaultLeave ?? '')

      // Backfill: add missing standard fields to draft paychecks
      if (cy.status === 'draft') {
        const patched = backfillPaychecks(cy, emps, defs)
        setCycle(patched)
        const { error: saveErr } = await supabase.from('payroll_cycles').update({ paychecks: patched.paychecks }).eq('id', patched.id)
        if (saveErr) console.error('Backfill save failed:', saveErr.message)
      } else {
        setCycle(cy)
      }
    }

    setLoading(false)
  }

  function backfillPaychecks(
    cy: PayrollCycle,
    emps: Employee[],
    defs: FieldDefinition[]
  ): PayrollCycle {
    const empById = new Map(emps.map(e => [e.id, e]))
    const defById = new Map(defs.map(d => [d.id, d]))

    const updatedPaychecks = cy.paychecks.map(pc => {
      const emp = empById.get(pc.employeeId)
      if (!emp) return pc

      // Backfill missing attendance fields (e.g., newly added field types)
      const existingAttIds = new Set(pc.attendanceFields.map(a => a.fieldDefinitionId))
      const attDefs = defs.filter(d => d.type === 'attendance')
      let newAttendance = [...pc.attendanceFields]
      for (const def of attDefs) {
        if (!existingAttIds.has(def.id)) {
          newAttendance.push({
            fieldDefinitionId: def.id,
            label: def.name,
            isItemized: false,
            items: [],
            value: 0,
            numericDays: 0,
            numericHours: 0,
          })
        }
      }

      const existingEarnIds = new Set(pc.earnings.map(e => e.fieldDefinitionId))
      const existingDedIds = new Set(pc.deductions.map(d => d.fieldDefinitionId))

      // Build a map of employee's current standard field defaults
      const empDefaults = new Map(emp.standardFields.map(sf => [sf.fieldDefinitionId, sf]))

      // Existing earnings: sync metadata (isSalaryStructure, isProrated), never touch values
      const isDaily = emp.compensationType === 'daily'
      let newEarnings = pc.earnings.map(e => {
        if (e.isAutoCalculated) return e
        const sf = empDefaults.get(e.fieldDefinitionId)
        if (!sf) return e
        const expectedProrated = isDaily && sf.isSalaryStructure
        const needsSync =
          (e.isSalaryStructure ?? false) !== (sf.isSalaryStructure ?? false) ||
          (e.isProrated ?? false) !== (expectedProrated ?? false)
        if (!needsSync) return e
        return { ...e, isSalaryStructure: sf.isSalaryStructure, isProrated: expectedProrated || undefined }
      })

      // Add missing earning fields
      for (const sf of emp.standardFields) {
        const def = defById.get(sf.fieldDefinitionId)
        if (!def || def.type !== 'earning' || existingEarnIds.has(def.id)) continue
        const prorated = isDaily && sf.isSalaryStructure
        if (def.isItemizable && sf.defaultItems?.length) {
          newEarnings.push({
            fieldDefinitionId: def.id, label: def.name, isItemized: true,
            items: sf.defaultItems, value: sf.defaultItems.reduce((s, i) => s + i.amount, 0),
            isSalaryStructure: sf.isSalaryStructure, isProrated: prorated || undefined,
          })
        } else {
          newEarnings.push({
            fieldDefinitionId: def.id, label: def.name, isItemized: false,
            items: [], value: sf.defaultValue ?? 0,
            isSalaryStructure: sf.isSalaryStructure, isProrated: prorated || undefined,
          })
        }
      }

      // For daily employees: ensure auto-calculated 底薪 and 工作補助 exist
      if (emp.compensationType === 'daily') {
        if (!existingEarnIds.has('auto-daily-base')) {
          newEarnings.unshift({
            fieldDefinitionId: 'auto-daily-base',
            label: '底薪',
            isItemized: false,
            items: [],
            value: 0,
            isAutoCalculated: true,
            formulaDisplay: `${(emp.dailyBasePay ?? 0).toLocaleString()}/日 × 0日`,
          })
        }
        if (!existingEarnIds.has('auto-daily-subsidy')) {
          newEarnings.splice(1, 0, {
            fieldDefinitionId: 'auto-daily-subsidy',
            label: '工作補助',
            isItemized: false,
            items: [],
            value: 0,
            isAutoCalculated: true,
            formulaDisplay: `${(emp.dailyWorkSubsidy ?? 0).toLocaleString()}/日 × 0日`,
          })
        }
      }

      // Existing deductions: don't touch values (user may have edited them)
      let newDeductions = [...pc.deductions]

      for (const sf of emp.standardFields) {
        const def = defById.get(sf.fieldDefinitionId)
        if (!def || def.type !== 'deduction' || existingDedIds.has(def.id)) continue
        let value = sf.defaultValue ?? 0
        if (def.name === '勞保費') value = emp.laborInsurance
        if (def.name === '健保費') value = emp.healthInsurance
        newDeductions.push({
          fieldDefinitionId: def.id, label: def.name, isItemized: false,
          items: [], value,
        })
      }

      const grossEarnings = newEarnings.reduce((s, e) => s + e.value, 0)
      const totalDeductions = newDeductions.reduce((s, d) => s + d.value, 0)
      const patched = {
        ...pc,
        attendanceFields: newAttendance,
        earnings: newEarnings,
        deductions: newDeductions,
        computed: { grossEarnings, totalDeductions, netPay: grossEarnings - totalDeductions },
      }
      return recalculatePaycheck(patched, emp)
    })

    // Always return updated cycle — recalculation may have changed computed
    // values even if no fields were added/updated
    return { ...cy, paychecks: updatedPaychecks }
  }

  async function approveCycle() {
    if (!cycle) return
    await supabase.from('payroll_cycles').update({ status: 'approved' }).eq('id', cycle.id)
    setCycle({ ...cycle, status: 'approved' })
  }

  async function unlockCycle() {
    if (!cycle) return
    await supabase.from('payroll_cycles').update({ status: 'draft' }).eq('id', cycle.id)
    setCycle({ ...cycle, status: 'draft' })
  }

  async function deleteCycle() {
    if (!cycle || cycle.status !== 'draft') return
    if (!confirm(`確定刪除「${cycle.label}」？此操作無法復原。`)) return
    await supabase.from('payroll_cycles').delete().eq('id', cycle.id)
    navigate('/payroll')
  }

  async function syncEmployees() {
    if (!cycle) return
    setSyncMsg(null)

    const [{ data: empData }, { data: fdData }] = await Promise.all([
      supabase.from('employees').select('*'),
      supabase.from('field_definitions').select('*'),
    ])

    const allEmps = (empData ?? []).map(toEmployee)
    const fieldDefs = (fdData ?? []).map(toFieldDef)

    // Include employees active during this cycle's month
    const adYear = cycle.year + 1911
    const monthStart = `${adYear}-${String(cycle.month).padStart(2, '0')}-01`
    const activeEmps = allEmps.filter(emp => {
      if (emp.isActive) return true
      if (!emp.terminationDate) return false
      return emp.terminationDate >= monthStart
    })
    const activeIds = new Set(activeEmps.map(e => e.id))
    const existingIds = new Set(cycle.paychecks.map(p => p.employeeId))

    // Remove paychecks for inactive employees
    const removed = cycle.paychecks.filter(p => !activeIds.has(p.employeeId))
    const kept = cycle.paychecks.filter(p => activeIds.has(p.employeeId))

    // Add paychecks for new active employees
    const newEmps = activeEmps.filter(e => !existingIds.has(e.id))
    const defaults = { days: cycle.defaultDays, leave: cycle.defaultLeave }
    const newPaychecks = newEmps.map(emp => buildPaycheckStub(emp, fieldDefs, defaults))

    const updatedPaychecks = [...kept, ...newPaychecks]

    if (removed.length === 0 && newEmps.length === 0) {
      setSyncMsg('所有在職員工已在此週期中，無需同步。')
      setTimeout(() => setSyncMsg(null), 3000)
      return
    }

    await supabase.from('payroll_cycles').update({ paychecks: updatedPaychecks }).eq('id', cycle.id)
    setCycle({ ...cycle, paychecks: updatedPaychecks })
    setEmployees(activeEmps)

    const msgs: string[] = []
    if (newEmps.length > 0) msgs.push(`新增 ${newEmps.length} 位：${newEmps.map(e => e.name).join('、')}`)
    if (removed.length > 0) {
      const removedNames = removed.map(p => empById.get(p.employeeId)?.name ?? '未知').join('、')
      msgs.push(`移除 ${removed.length} 位：${removedNames}`)
    }
    setSyncMsg(msgs.join('；'))
    setTimeout(() => setSyncMsg(null), 5000)
  }

  const empById = new Map(employees.map(e => [e.id, e]))

  async function applyAttendanceDefaults() {
    if (!cycle) return
    const days = editDays.trim()
    const leave = editLeave.trim()

    const updatedPaychecks = cycle.paychecks.map(pc => {
      const emp = empById.get(pc.employeeId)
      const patched = {
        ...pc,
        attendanceFields: pc.attendanceFields.map(f => {
          if (f.label === '日數' && days) return { ...f, textValue: days, numericDays: parseFloat(days) || 0 }
          if (f.label === '休假' && leave) return { ...f, textValue: leave, numericDays: parseFloat(leave) || 0 }
          return f
        }),
      }
      return emp ? recalculatePaycheck(patched, emp) : patched
    })

    // Update paychecks first (always works), then try column defaults separately
    await supabase.from('payroll_cycles').update({ paychecks: updatedPaychecks }).eq('id', cycle.id)
    // Column defaults may not exist if migration hasn't been run — that's fine
    supabase.from('payroll_cycles').update({
      default_days: days || null,
      default_leave: leave || null,
    }).eq('id', cycle.id).then(() => {})

    setCycle({ ...cycle, paychecks: updatedPaychecks, defaultDays: days || undefined, defaultLeave: leave || undefined })
    setSyncMsg('已將日數與休假套用至所有員工。')
    setTimeout(() => setSyncMsg(null), 3000)
  }

  function empName(employeeId: string) {
    return empById.get(employeeId)?.name ?? '（未知）'
  }

  function paycheckBadge(pc: Paycheck) {
    if (pc.computed.grossEarnings > 0) return { label: '已填', cls: 'bg-green-100 text-green-700' }
    return { label: '未填', cls: 'bg-gray-100 text-gray-400' }
  }

  function totalAttDays(pc: Paycheck): number {
    return pc.attendanceFields.reduce((s, f) => s + (f.numericDays ?? 0) + (f.numericHours ?? 0) / 8, 0)
  }

  // Expected days in this cycle's month
  const daysInMonth = cycle ? new Date(cycle.year + 1911, cycle.month, 0).getDate() : 0

  if (loading) return <div className="p-[32px] text-[14px] text-gray-400">載入中…</div>
  if (!cycle) return <div className="p-[32px] text-[14px] text-gray-500">找不到此薪資週期</div>

  const isApproved = cycle.status === 'approved'

  return (
    <>
      {/* ── Main content (hidden on print) ── */}
      <div className="p-[32px] no-print">
        <button
          onClick={() => navigate('/payroll')}
          className="text-[13px] text-gray-400 hover:text-gray-600 mb-[20px] flex items-center gap-[4px]"
        >
          ← 返回薪資週期
        </button>

        {/* Header */}
        <div className="flex items-start justify-between mb-[28px]">
          <div className="flex items-center gap-[12px]">
            <h1 className="text-[22px] font-semibold text-gray-900">{cycle.label}</h1>
            <span className={`text-[12px] font-medium px-[8px] py-[3px] rounded-full ${isApproved ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
              {isApproved ? '已核准' : '草稿'}
            </span>
          </div>
          <div className="flex items-center gap-[8px]">
            {!isApproved && (
              <button
                onClick={syncEmployees}
                className="text-[13px] border border-gray-300 hover:border-gray-400 text-gray-700 px-[14px] py-[7px] rounded-[6px] transition-colors"
              >
                同步員工
              </button>
            )}
            <button
              onClick={() => setPrintMode('payslips')}
              className="text-[13px] border border-gray-300 hover:border-gray-400 text-gray-700 px-[14px] py-[7px] rounded-[6px] transition-colors"
            >
              列印所有薪資單
            </button>
            <button
              onClick={() => setPrintMode('transfer')}
              className="text-[13px] border border-gray-300 hover:border-gray-400 text-gray-700 px-[14px] py-[7px] rounded-[6px] transition-colors"
            >
              匯出轉帳清單
            </button>
            <button
              onClick={() => setPrintMode('review')}
              className="text-[13px] border border-gray-300 hover:border-gray-400 text-gray-700 px-[14px] py-[7px] rounded-[6px] transition-colors"
            >
              列印審核表
            </button>
            {isApproved ? (
              <button
                onClick={unlockCycle}
                className="text-[13px] border border-gray-300 hover:border-red-300 hover:text-red-600 text-gray-600 px-[14px] py-[7px] rounded-[6px] transition-colors"
              >
                解鎖
              </button>
            ) : (
              <>
                <button
                  onClick={deleteCycle}
                  className="text-[13px] border border-gray-300 hover:border-red-300 hover:text-red-600 text-gray-600 px-[14px] py-[7px] rounded-[6px] transition-colors"
                >
                  刪除
                </button>
                <button
                  onClick={approveCycle}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium px-[14px] py-[7px] rounded-[6px] transition-colors"
                >
                  核准
                </button>
              </>
            )}
          </div>
        </div>

        {/* Attendance defaults */}
        {!isApproved && (
          <div className="flex items-end gap-[12px] mb-[20px] max-w-[820px]">
            <div className="flex flex-col gap-[4px]">
              <label className="text-[11px] font-medium text-gray-400 uppercase tracking-wide">日數</label>
              <input
                type="text"
                value={editDays}
                onChange={e => setEditDays(e.target.value)}
                placeholder="例：22"
                className="border border-gray-300 rounded-[6px] px-[10px] py-[6px] text-[14px] w-[80px] outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex flex-col gap-[4px]">
              <label className="text-[11px] font-medium text-gray-400 uppercase tracking-wide">休假</label>
              <input
                type="text"
                value={editLeave}
                onChange={e => setEditLeave(e.target.value)}
                placeholder="例：8"
                className="border border-gray-300 rounded-[6px] px-[10px] py-[6px] text-[14px] w-[80px] outline-none focus:border-blue-500"
              />
            </div>
            <button
              onClick={applyAttendanceDefaults}
              className="text-[13px] border border-gray-300 hover:border-blue-400 hover:text-blue-600 text-gray-600 px-[12px] py-[6px] rounded-[6px] transition-colors"
            >
              套用至所有員工
            </button>
          </div>
        )}

        {syncMsg && (
          <div className="mb-[16px] bg-blue-50 border border-blue-200 rounded-[6px] px-[14px] py-[10px] text-[13px] text-blue-700 max-w-[820px]">
            {syncMsg}
          </div>
        )}

        {/* Employee table */}
        <div className="bg-white border border-gray-200 rounded-[8px] overflow-hidden max-w-[820px]">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="text-left px-[16px] py-[10px] text-[12px] font-medium text-gray-500">姓名</th>
                <th className="text-right px-[16px] py-[10px] text-[12px] font-medium text-gray-500">應領合計</th>
                <th className="text-right px-[16px] py-[10px] text-[12px] font-medium text-gray-500">應扣合計</th>
                <th className="text-right px-[16px] py-[10px] text-[12px] font-medium text-gray-500">實領金額</th>
                <th className="text-center px-[16px] py-[10px] text-[12px] font-medium text-gray-500">出勤天數<span className="text-gray-400 font-normal">/{daysInMonth}</span></th>
              </tr>
            </thead>
            <tbody>
              {cycle.paychecks.map((pc, i) => {
                const badge = paycheckBadge(pc)
                return (
                  <tr
                    key={pc.id}
                    onClick={() => navigate(`/payroll/${cycle.id}/${pc.employeeId}`)}
                    className={`cursor-pointer hover:bg-blue-50 transition-colors ${i < cycle.paychecks.length - 1 ? 'border-b border-gray-100' : ''}`}
                  >
                    <td className="px-[16px] py-[13px] font-medium text-gray-800">{empName(pc.employeeId)}</td>
                    <td className="px-[16px] py-[13px] text-right text-gray-600">{pc.computed.grossEarnings.toLocaleString()}</td>
                    <td className="px-[16px] py-[13px] text-right text-gray-600">{pc.computed.totalDeductions.toLocaleString()}</td>
                    <td className="px-[16px] py-[13px] text-right font-semibold text-gray-900">{pc.computed.netPay.toLocaleString()}</td>
                    <td className="px-[16px] py-[13px] text-center">
                      {(() => {
                        const total = totalAttDays(pc)
                        if (total === 0) return <span className="text-[12px] text-gray-300">—</span>
                        const match = Math.abs(total - daysInMonth) < 0.01
                        return (
                          <span className={`text-[12px] font-medium ${match ? 'text-green-600' : 'text-amber-600'}`}>
                            {total % 1 === 0 ? total : total.toFixed(1)}
                          </span>
                        )
                      })()}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Print: payslips ── */}
      {printMode === 'payslips' && (
        <PrintPayslips cycle={cycle} empById={empById} />
      )}

      {/* ── Print: transfer summary ── */}
      {printMode === 'transfer' && (
        <PrintTransfer cycle={cycle} empById={empById} />
      )}

      {/* ── Print: review table ── */}
      {printMode === 'review' && (
        <PrintReview cycle={cycle} empById={empById} />
      )}
    </>
  )
}

// ─── Print components ─────────────────────────────────────────────────────────

function PrintPayslips({ cycle, empById }: { cycle: PayrollCycle; empById: Map<string, Employee> }) {
  const PER_PAGE = 4

  // Group into chunks of PER_PAGE
  const pages: Paycheck[][] = []
  for (let i = 0; i < cycle.paychecks.length; i += PER_PAGE) {
    pages.push(cycle.paychecks.slice(i, i + PER_PAGE))
  }

  return (
    <div className="print-only" style={{ fontFamily: 'sans-serif' }}>
      {pages.map((page, pi) => (
        <div key={pi} style={{ pageBreakAfter: pi < pages.length - 1 ? 'always' : 'auto' }}>
          {page.map((pc, i) => (
            <div key={pc.id}>
              {i > 0 && (
                <div style={{ borderTop: '1px dashed #bbb', margin: '2px 0', textAlign: 'center', fontSize: '9px', color: '#bbb' }}>✂</div>
              )}
              <PayslipCompact paycheck={pc} employee={empById.get(pc.employeeId)} cycle={cycle} />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function PayslipCompact({ paycheck, employee, cycle }: {
  paycheck: Paycheck
  employee: Employee | undefined
  cycle: PayrollCycle
}) {
  const att = paycheck.attendanceFields
    .filter(f => (f.numericDays ?? 0) > 0 || (f.numericHours ?? 0) > 0 || f.textValue)
    .map(f => {
      const d = f.numericDays ?? 0
      const h = f.numericHours ?? 0
      const val = d > 0 && h > 0 ? `${d}日${h}時` : d > 0 ? `${d}` : h > 0 ? `${h}時` : f.textValue ?? ''
      return `${f.label}${val}`
    })
    .join('  ')

  const s = { cell: { padding: '0 6px', fontSize: '14px', lineHeight: '20px' } as const }

  return (
    <div style={{ padding: '8px 0', fontSize: '14px' }}>
      {/* Header line */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '3px' }}>
        <span style={{ fontWeight: 700, fontSize: '15px' }}>詠昱 {cycle.label}　{employee?.name}</span>
        <span style={{ fontSize: '13px', color: '#666' }}>{att}</span>
        <span style={{ fontWeight: 700, fontSize: '16px' }}>實領 {paycheck.computed.netPay.toLocaleString()}</span>
      </div>
      {/* Earnings + deductions in one compact row */}
      <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: '1px solid #999' }}>
        <tr style={{ verticalAlign: 'top' }}>
          {/* Earnings */}
          <td style={{ ...s.cell, width: '50%', borderRight: '1px solid #ddd', paddingTop: '3px' }}>
            {paycheck.earnings.map(e => (
              <div key={e.fieldDefinitionId + e.label} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{e.label}</span><span>{e.value.toLocaleString()}</span>
              </div>
            ))}
            <div style={{ borderTop: '1px solid #ccc', fontWeight: 600, display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
              <span>應領</span><span>{paycheck.computed.grossEarnings.toLocaleString()}</span>
            </div>
          </td>
          {/* Deductions */}
          <td style={{ ...s.cell, width: '50%', paddingTop: '3px' }}>
            {paycheck.deductions.map(d => (
              <div key={d.fieldDefinitionId + d.label} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{d.label}</span><span>{d.value.toLocaleString()}</span>
              </div>
            ))}
            <div style={{ borderTop: '1px solid #ccc', fontWeight: 600, display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
              <span>應扣</span><span>{paycheck.computed.totalDeductions.toLocaleString()}</span>
            </div>
          </td>
        </tr>
      </table>
    </div>
  )
}

function PrintTransfer({ cycle, empById }: { cycle: PayrollCycle; empById: Map<string, Employee> }) {
  const sorted = [...cycle.paychecks].sort((a, b) => {
    const na = empById.get(a.employeeId)?.name ?? ''
    const nb = empById.get(b.employeeId)?.name ?? ''
    return na.localeCompare(nb, 'zh-TW')
  })
  const total = sorted.reduce((s, p) => s + p.computed.netPay, 0)

  return (
    <div className="print-only" style={{ fontFamily: 'sans-serif', padding: '24px' }}>
      <div style={{ textAlign: 'center', marginBottom: '24px' }}>
        <div style={{ fontSize: '22px', fontWeight: 700, letterSpacing: '4px' }}>詠昱</div>
        <div style={{ fontSize: '16px', marginTop: '4px' }}>{cycle.label} 薪資轉帳清單</div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15px' }}>
        <thead>
          <tr style={{ borderTop: '2px solid #333', borderBottom: '1px solid #999' }}>
            <th style={{ textAlign: 'center', padding: '8px 10px', width: '48px' }}>序號</th>
            <th style={{ textAlign: 'left', padding: '8px 10px' }}>姓名</th>
            <th style={{ textAlign: 'left', padding: '8px 10px' }}>帳號</th>
            <th style={{ textAlign: 'right', padding: '8px 10px' }}>實領金額</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((pc, i) => (
            <tr key={pc.id} style={{ borderBottom: '1px solid #e5e5e5' }}>
              <td style={{ textAlign: 'center', padding: '8px 10px', color: '#666' }}>{i + 1}</td>
              <td style={{ padding: '8px 10px' }}>{empById.get(pc.employeeId)?.name ?? pc.employeeId}</td>
              <td style={{ padding: '8px 10px' }} />
              <td style={{ textAlign: 'right', padding: '8px 10px' }}>{pc.computed.netPay.toLocaleString()}</td>
            </tr>
          ))}
          <tr style={{ borderTop: '2px solid #333', fontWeight: 700 }}>
            <td colSpan={3} style={{ padding: '10px 10px', fontSize: '16px' }}>合計</td>
            <td style={{ textAlign: 'right', padding: '10px 10px', fontSize: '18px' }}>{total.toLocaleString()}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function PrintReview({ cycle, empById }: { cycle: PayrollCycle; empById: Map<string, Employee> }) {
  const sorted = [...cycle.paychecks]
    .filter(pc => pc.computed.grossEarnings > 0 || pc.computed.totalDeductions > 0)
    .sort((a, b) => {
      const na = empById.get(a.employeeId)?.name ?? ''
      const nb = empById.get(b.employeeId)?.name ?? ''
      return na.localeCompare(nb, 'zh-TW')
    })

  return (
    <div className="print-only" style={{ fontFamily: 'sans-serif, "Noto Sans TC", "Microsoft JhengHei"' }}>
      <style>{`
        @page { size: A4 landscape; margin: 10mm 12mm; }
        .review-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .review-card { break-inside: avoid; border: 0.5px solid #ccc; border-radius: 4px; overflow: hidden; }
        .review-card-header { background: #f7f7f7; padding: 5px 10px; border-bottom: 0.5px solid #ccc; display: flex; justify-content: space-between; align-items: center; }
        .review-card-body { padding: 0; }
        .review-att { padding: 4px 10px; border-bottom: 0.5px solid #eee; display: flex; flex-wrap: wrap; gap: 4px 12px; }
        .review-att-pill { font-size: 13px; }
        .review-att-pill span.lbl { color: #888; }
        .review-att-pill span.val { font-weight: 600; color: #333; margin-left: 2px; }
        .review-cols { display: grid; grid-template-columns: 1fr 0.5px 1fr; }
        .review-col { padding: 5px 10px 3px; }
        .review-col-divider { background: #ddd; }
        .review-col-label { font-size: 12px; font-weight: 600; color: #999; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 3px; }
        .review-row { display: flex; justify-content: space-between; font-size: 14px; line-height: 20px; }
        .review-row-sub { display: flex; justify-content: space-between; font-size: 13px; line-height: 18px; color: #888; padding-left: 10px; }
        .review-footer { display: grid; grid-template-columns: 1fr 0.5px 1fr 0.5px 1fr; border-top: 0.5px solid #ccc; }
        .review-footer-cell { padding: 5px 10px; font-size: 14px; display: flex; justify-content: space-between; }
        .review-footer-divider { background: #ddd; }
        .review-approval { padding: 6px 10px; border-top: 0.5px solid #ccc; display: flex; gap: 20px; font-size: 13px; color: #888; }
        .review-approval-field { flex: 1; border-bottom: 1px dashed #bbb; padding-bottom: 10px; }
      `}</style>

      {/* Page header */}
      <div style={{ textAlign: 'center', marginBottom: '10px', paddingBottom: '8px', borderBottom: '1px solid #333' }}>
        <div style={{ fontSize: '20px', fontWeight: 700, letterSpacing: '4px' }}>
          詠昱　{cycle.label}　薪資審核表
        </div>
        <div style={{ fontSize: '14px', color: '#666', marginTop: '4px' }}>
          共 {sorted.length} 名員工　請核閱後簽名確認
        </div>
      </div>

      {/* Cards grid */}
      <div className="review-grid">
        {sorted.map(pc => {
          const emp = empById.get(pc.employeeId)
          const attPills = pc.attendanceFields.filter(f => (f.numericDays ?? 0) > 0 || (f.numericHours ?? 0) > 0)
          const visibleEarnings = pc.earnings.filter(e => e.value !== 0)
          const visibleDeductions = pc.deductions.filter(d => d.value !== 0)

          return (
            <div key={pc.id} className="review-card">
              {/* Header */}
              <div className="review-card-header">
                <span style={{ fontSize: '15px', fontWeight: 500 }}>{emp?.name ?? '?'}</span>
                <span style={{ fontSize: '16px', fontWeight: 700 }}>實領 {pc.computed.netPay.toLocaleString()}</span>
              </div>

              <div className="review-card-body">
                {/* Attendance pills */}
                {attPills.length > 0 && (
                  <div className="review-att">
                    {attPills.map(f => {
                      const d = f.numericDays ?? 0
                      const h = f.numericHours ?? 0
                      const val = d > 0 && h > 0 ? `${d}日${h}H` : d > 0 ? `${d}日` : `${h}H`
                      return (
                        <span key={f.fieldDefinitionId} className="review-att-pill">
                          <span className="lbl">{f.label}</span> <span className="val">{val}</span>
                        </span>
                      )
                    })}
                  </div>
                )}

                {/* Two columns: earnings | deductions */}
                <div className="review-cols">
                  <div className="review-col">
                    <div className="review-col-label">應領</div>
                    {visibleEarnings.map(e => (
                      <div key={e.fieldDefinitionId + e.label}>
                        <div className="review-row">
                          <span>{e.label}</span><span>{e.value.toLocaleString()}</span>
                        </div>
                        {e.isItemized && e.items.map((it, j) => (
                          <div key={j} className="review-row-sub">
                            <span>└ {it.label || `項目${j + 1}`}</span><span>{it.amount.toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="review-col-divider" />
                  <div className="review-col">
                    <div className="review-col-label">應扣</div>
                    {visibleDeductions.map(d => (
                      <div key={d.fieldDefinitionId + d.label} className="review-row">
                        <span>{d.label}</span><span>{d.value.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Footer totals */}
                <div className="review-footer">
                  <div className="review-footer-cell">
                    <span style={{ color: '#888' }}>應領合計</span>
                    <span style={{ fontWeight: 600 }}>{pc.computed.grossEarnings.toLocaleString()}</span>
                  </div>
                  <div className="review-footer-divider" />
                  <div className="review-footer-cell">
                    <span style={{ color: '#888' }}>應扣合計</span>
                    <span style={{ fontWeight: 600 }}>{pc.computed.totalDeductions.toLocaleString()}</span>
                  </div>
                  <div className="review-footer-divider" />
                  <div className="review-footer-cell">
                    <span style={{ color: '#888' }}>實領金額</span>
                    <span style={{ fontWeight: 700, fontSize: '16px' }}>{pc.computed.netPay.toLocaleString()}</span>
                  </div>
                </div>

                {/* Approval line */}
                <div className="review-approval">
                  <div>核准 <div className="review-approval-field" /></div>
                  <div style={{ flex: 2 }}>修改說明 <div className="review-approval-field" /></div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
