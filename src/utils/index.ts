import type { Employee, FieldDefinition, FieldEntry, Paycheck } from '../types'

export function rocYear(date: Date): string {
  const roc = date.getFullYear() - 1911
  const month = date.getMonth() + 1
  return `${roc}年${month}月`
}

export function rocLabel(rocYear: number, month: number): string {
  return `${rocYear}年${month}月`
}

export function calculateNetPay(
  earnings: FieldEntry[],
  deductions: FieldEntry[]
): { grossEarnings: number; totalDeductions: number; netPay: number } {
  const grossEarnings = earnings.reduce((sum, e) => sum + e.value, 0)
  const totalDeductions = deductions.reduce((sum, d) => sum + d.value, 0)
  const netPay = grossEarnings - totalDeductions
  return { grossEarnings, totalDeductions, netPay }
}

// ─── attendance helpers ──────────────────────────────────────────────────────


export function getAttDays(attendanceFields: FieldEntry[], label: string): number {
  const f = attendanceFields.find(a => a.label === label)
  if (!f) return 0
  return (f.numericDays ?? 0) + (f.numericHours ?? 0) / 8
}

// ─── recalculate paycheck ────────────────────────────────────────────────────

export function recalculatePaycheck(pc: Paycheck, employee: Employee): Paycheck {
  if (employee.compensationType === 'daily') return recalcDaily(pc, employee)
  return recalcStandard(pc, employee)
}

function recalcStandard(pc: Paycheck, employee: Employee): Paycheck {
  const notes: string[] = []

  // Base comp = sum of 薪資結構 default values from the employee profile
  const salaryStructureFields = employee.standardFields.filter(sf => sf.isSalaryStructure)
  const baseComp = salaryStructureFields.length > 0
    ? salaryStructureFields.reduce((s, sf) => s + (sf.defaultValue ?? 0), 0)
    : pc.earnings.filter(e => !e.isAutoCalculated).reduce((s, e) => s + e.value, 0)

  const personalDays = getAttDays(pc.attendanceFields, '事假')
  const unpaidDays = getAttDays(pc.attendanceFields, '無薪假')
  const absentDays = personalDays + unpaidDays

  // 全勤獎金 adjustment based on 事假 + 無薪假
  const attendanceBonusSf = employee.standardFields.find(sf => {
    return pc.earnings.some(e => e.fieldDefinitionId === sf.fieldDefinitionId && e.label === '全勤獎金')
  })
  const attendanceBonusDefault = attendanceBonusSf?.defaultValue ?? 0

  const absentLabel = [personalDays > 0 ? `事假${personalDays}日` : '', unpaidDays > 0 ? `無薪假${unpaidDays}日` : ''].filter(Boolean).join('＋')

  let earnings = pc.earnings.map(e => {
    if (e.label !== '全勤獎金') return e
    if (attendanceBonusDefault === 0) return e

    if (absentDays >= 2) {
      notes.push(`${absentLabel}（合計 ≥ 2日），全勤獎金歸零（原 ${attendanceBonusDefault.toLocaleString()}）`)
      return { ...e, value: 0, isAutoCalculated: true, formulaDisplay: `${absentLabel} ≥ 2日，全勤獎金 = 0` }
    }
    if (absentDays >= 1) {
      const half = Math.round(attendanceBonusDefault / 2)
      notes.push(`${absentLabel}（合計1日），全勤獎金減半：${attendanceBonusDefault.toLocaleString()} × 50% = ${half.toLocaleString()}`)
      return { ...e, value: half, isAutoCalculated: true, formulaDisplay: `${absentLabel}，${attendanceBonusDefault.toLocaleString()} × 50%` }
    }
    // No absent days — restore full value
    return { ...e, value: attendanceBonusDefault, isAutoCalculated: undefined, formulaDisplay: undefined }
  })

  // Build auto deductions from leave
  const leaveTypes = [
    { label: '無薪假', deductionLabel: '無薪假扣款', fieldId: 'auto-unpaid-leave', rate: 1 },
    { label: '事假', deductionLabel: '事假扣款', fieldId: 'auto-personal-leave', rate: 1 },
    { label: '病假', deductionLabel: '病假扣款', fieldId: 'auto-sick-leave', rate: 0.5 },
  ]

  let deductions = pc.deductions.filter(d => !d.isAutoCalculated)

  for (const lt of leaveTypes) {
    const days = getAttDays(pc.attendanceFields, lt.label)
    if (days > 0) {
      const value = Math.round(baseComp / 30 * days * lt.rate)
      const daysDisplay = days % 1 === 0 ? `${days}日` : `${days}日`
      const rateDisplay = lt.rate === 1 ? '' : ` × ${lt.rate * 100}%`
      deductions.push({
        fieldDefinitionId: lt.fieldId,
        label: lt.deductionLabel,
        isItemized: false,
        items: [],
        value,
        isAutoCalculated: true,
        formulaDisplay: `${baseComp.toLocaleString()} ÷ 30 × ${daysDisplay}${rateDisplay}`,
      })
      notes.push(`${lt.label} ${daysDisplay}：${lt.deductionLabel} ${value.toLocaleString()}（${baseComp.toLocaleString()} ÷ 30 × ${daysDisplay}${rateDisplay}）`)
    }
  }

  const grossEarnings = earnings.reduce((s, e) => s + e.value, 0)
  const totalDeductions = deductions.reduce((s, d) => s + d.value, 0)

  return {
    ...pc,
    earnings,
    deductions,
    adjustmentNotes: notes,
    computed: { grossEarnings, totalDeductions, netPay: grossEarnings - totalDeductions },
  }
}

function recalcDaily(pc: Paycheck, employee: Employee): Paycheck {
  const notes: string[] = []

  const workDays = getAttDays(pc.attendanceFields, '日數')
  const leaveDays = getAttDays(pc.attendanceFields, '休假')
  const annualDays = getAttDays(pc.attendanceFields, '特休')
  const unpaidDays = getAttDays(pc.attendanceFields, '無薪假')
  const personalDays = getAttDays(pc.attendanceFields, '事假')

  const baseRate = employee.dailyBasePay ?? 0
  const subsidyRate = employee.dailyWorkSubsidy ?? 0

  // 底薪 = 底薪率 × (日數 + 特休 + 休假)
  const baseDays = workDays + annualDays + leaveDays
  const baseValue = Math.round(baseRate * baseDays)
  const baseFormula = `${baseRate.toLocaleString()}/日 × ${baseDays}日`
  if (baseDays > 0) notes.push(`底薪：${baseRate.toLocaleString()}/日 × ${baseDays}日（日數${workDays}＋特休${annualDays}＋休假${leaveDays}）= ${baseValue.toLocaleString()}`)

  // 工作補助 = 工作補助率 × (日數 + 特休)
  const subsidyDays = workDays + annualDays
  const subsidyValue = Math.round(subsidyRate * subsidyDays)
  const subsidyFormula = `${subsidyRate.toLocaleString()}/日 × ${subsidyDays}日`
  if (subsidyDays > 0) notes.push(`工作補助：${subsidyRate.toLocaleString()}/日 × ${subsidyDays}日（日數${workDays}＋特休${annualDays}）= ${subsidyValue.toLocaleString()}`)

  // 全勤獎金 adjustment based on 事假 + 無薪假
  const attendanceBonusSf = employee.standardFields.find(sf => {
    return pc.earnings.some(e => e.fieldDefinitionId === sf.fieldDefinitionId && e.label === '全勤獎金')
  })
  const attendanceBonusDefault = attendanceBonusSf?.defaultValue ?? 0
  const absentDays = personalDays + unpaidDays
  const absentLabel = [personalDays > 0 ? `事假${personalDays}日` : '', unpaidDays > 0 ? `無薪假${unpaidDays}日` : ''].filter(Boolean).join('＋')

  let earnings = pc.earnings.map(e => {
    if (e.isAutoCalculated && e.label === '底薪') {
      return { ...e, value: baseValue, formulaDisplay: baseFormula }
    }
    if (e.isAutoCalculated && e.label === '工作補助') {
      return { ...e, value: subsidyValue, formulaDisplay: subsidyFormula }
    }
    // 全勤獎金 rule
    if (e.label === '全勤獎金' && attendanceBonusDefault > 0) {
      if (absentDays >= 2) {
        notes.push(`${absentLabel}（合計 ≥ 2日），全勤獎金歸零（原 ${attendanceBonusDefault.toLocaleString()}）`)
        return { ...e, value: 0, isAutoCalculated: true, formulaDisplay: `${absentLabel} ≥ 2日，全勤獎金 = 0` }
      }
      if (absentDays >= 1) {
        const half = Math.round(attendanceBonusDefault / 2)
        notes.push(`${absentLabel}（合計1日），全勤獎金減半：${attendanceBonusDefault.toLocaleString()} × 50% = ${half.toLocaleString()}`)
        return { ...e, value: half, isAutoCalculated: true, formulaDisplay: `${absentLabel}，${attendanceBonusDefault.toLocaleString()} × 50%` }
      }
      return { ...e, value: attendanceBonusDefault, isAutoCalculated: undefined, formulaDisplay: undefined }
    }
    return e
  })

  // Prorate standard comp for unpaid/personal leave
  const leaveDaysForProrate = unpaidDays + personalDays
  let deductions = pc.deductions.filter(d => !d.isAutoCalculated)

  if (leaveDaysForProrate > 0) {
    const proratedDefaults = employee.standardFields.filter(sf => sf.isSalaryStructure)
    const totalProratable = proratedDefaults.reduce((s, sf) => s + (sf.defaultValue ?? 0), 0)

    if (totalProratable > 0) {
      const deductionValue = Math.round(totalProratable / 30 * leaveDaysForProrate)
      const daysLabel = `${leaveDaysForProrate}日`
      deductions.push({
        fieldDefinitionId: 'auto-daily-prorate',
        label: '無薪假薪資調整',
        isItemized: false,
        items: [],
        value: deductionValue,
        isAutoCalculated: true,
        formulaDisplay: `${totalProratable.toLocaleString()} ÷ 30 × ${daysLabel}`,
      })
      notes.push(`按日計薪項目無薪假薪資調整：${totalProratable.toLocaleString()} ÷ 30 × ${daysLabel} = ${deductionValue.toLocaleString()}`)
    }
  }

  const grossEarnings = earnings.reduce((s, e) => s + e.value, 0)
  const totalDeductions = deductions.reduce((s, d) => s + d.value, 0)

  return {
    ...pc,
    earnings,
    deductions,
    adjustmentNotes: notes,
    computed: { grossEarnings, totalDeductions, netPay: grossEarnings - totalDeductions },
  }
}

// ─── build paycheck stub ─────────────────────────────────────────────────────

export function buildPaycheckStub(
  employee: Employee,
  fieldDefs: FieldDefinition[],
  defaults?: { days?: string; leave?: string }
): Paycheck {
  const defById = new Map(fieldDefs.map(f => [f.id, f]))

  const attendanceDefaults: Record<string, string> = {}
  if (defaults?.days) attendanceDefaults['日數'] = defaults.days
  if (defaults?.leave) attendanceDefaults['休假'] = defaults.leave

  // Standard attendance fields in display order; non-default fields are added on demand
  const STANDARD_ATT_ORDER = ['日數', '休假', '事假', '無薪假', '特休', '病假']
  const attDefs = fieldDefs.filter(f => f.type === 'attendance')

  // Include standard fields (in order) + any other default fields
  const orderedDefs: FieldDefinition[] = []
  for (const name of STANDARD_ATT_ORDER) {
    const def = attDefs.find(d => d.name === name)
    if (def) orderedDefs.push(def)
  }
  // Add any remaining default attendance fields not in the standard order
  for (const def of attDefs) {
    if (!orderedDefs.includes(def) && def.isDefault) orderedDefs.push(def)
  }

  const attendanceFields: FieldEntry[] = orderedDefs.map(def => {
    const defaultText = attendanceDefaults[def.name] ?? ''
    return {
      fieldDefinitionId: def.id,
      label: def.name,
      isItemized: false,
      items: [],
      value: 0,
      textValue: defaultText,
      numericDays: parseFloat(defaultText) || 0,
      numericHours: 0,
    }
  })

  // Build earnings from standardFields
  // For daily employees, standard earnings are prorated on unpaid/personal leave
  const isDaily = employee.compensationType === 'daily'
  let earnings: FieldEntry[] = employee.standardFields
    .filter(sf => defById.get(sf.fieldDefinitionId)?.type === 'earning')
    .map(sf => {
      const def = defById.get(sf.fieldDefinitionId)!
      if (def.isItemizable && sf.defaultItems?.length) {
        return {
          fieldDefinitionId: def.id,
          label: def.name,
          isItemized: true,
          items: sf.defaultItems,
          value: sf.defaultItems.reduce((s, i) => s + i.amount, 0),
          isSalaryStructure: sf.isSalaryStructure,
          isProrated: isDaily || undefined,
        }
      }
      return {
        fieldDefinitionId: def.id,
        label: def.name,
        isItemized: false,
        items: [],
        value: sf.defaultValue ?? 0,
        isSalaryStructure: sf.isSalaryStructure,
        isProrated: isDaily || undefined,
      }
    })

  // For daily type: prepend auto-calculated 底薪 and 工作補助
  if (employee.compensationType === 'daily') {
    const autoEarnings: FieldEntry[] = [
      {
        fieldDefinitionId: 'auto-daily-base',
        label: '底薪',
        isItemized: false,
        items: [],
        value: 0,
        isAutoCalculated: true,
        formulaDisplay: `${(employee.dailyBasePay ?? 0).toLocaleString()}/日 × 0日`,
      },
      {
        fieldDefinitionId: 'auto-daily-subsidy',
        label: '工作補助',
        isItemized: false,
        items: [],
        value: 0,
        isAutoCalculated: true,
        formulaDisplay: `${(employee.dailyWorkSubsidy ?? 0).toLocaleString()}/日 × 0日`,
      },
    ]
    earnings = [...autoEarnings, ...earnings]
  }

  const deductions: FieldEntry[] = employee.standardFields
    .filter(sf => defById.get(sf.fieldDefinitionId)?.type === 'deduction')
    .map(sf => {
      const def = defById.get(sf.fieldDefinitionId)!
      let value = sf.defaultValue ?? 0
      if (def.name === '勞保費') value = employee.laborInsurance
      if (def.name === '健保費') value = employee.healthInsurance
      return {
        fieldDefinitionId: def.id,
        label: def.name,
        isItemized: false,
        items: [],
        value,
      }
    })

  const stub: Paycheck = {
    id: crypto.randomUUID(),
    employeeId: employee.id,
    attendanceFields,
    earnings,
    deductions,
    computed: { grossEarnings: 0, totalDeductions: 0, netPay: 0 },
  }

  // Run recalculation to set initial computed values
  const result = recalculatePaycheck(stub, employee)
  return result
}
