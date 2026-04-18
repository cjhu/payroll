export interface LineItem {
  label?: string
  amount: number
}

export interface FieldEntry {
  fieldDefinitionId: string   // or "adhoc"
  label: string
  isItemized: boolean
  items: LineItem[]
  value: number               // sum of items or direct entry
  textValue?: string          // for attendance fields (free text)
  numericDays?: number        // structured days input (attendance)
  numericHours?: number       // structured hours input (attendance)
  isAutoCalculated?: boolean  // if true, value is computed and read-only
  formulaDisplay?: string     // e.g. "32,450 ÷ 30 × 2日"
  isSalaryStructure?: boolean // 薪資結構 — factors into leave deduction calc
  isProrated?: boolean        // for daily employees: prorated on unpaid/personal leave
}

export type CompensationType = 'standard' | 'daily'

export interface FieldAssignment {
  fieldDefinitionId: string
  defaultValue?: number
  defaultItems?: LineItem[]
  isSalaryStructure?: boolean  // 薪資結構 — factors into unpaid leave deduction
}

export interface FieldDefinition {
  id: string
  name: string                // Chinese label e.g. "全勤獎金"
  type: 'earning' | 'deduction' | 'attendance'
  isDefault: boolean
  isItemizable: boolean
  defaultValue?: number
}

export interface Employee {
  id: string
  name: string
  isActive: boolean
  terminationDate?: string    // YYYY-MM-DD, when the employee left
  laborInsurance: number      // 勞保費
  healthInsurance: number     // 健保費
  compensationType: CompensationType
  dailyBasePay?: number       // 底薪/日 (daily type only)
  dailyWorkSubsidy?: number   // 工作補助/日 (daily type only)
  standardFields: FieldAssignment[]
}

export interface Paycheck {
  id: string
  employeeId: string
  attendanceFields: FieldEntry[]
  earnings: FieldEntry[]
  deductions: FieldEntry[]
  adjustmentNotes?: string[]  // system-generated explanations of auto adjustments
  computed: {
    grossEarnings: number
    totalDeductions: number
    netPay: number
  }
}

export interface PayrollCycle {
  id: string
  label: string               // e.g. "115年3月"
  year: number                // ROC year
  month: number
  status: 'draft' | 'approved'
  defaultDays?: string        // 日數 default for all employees
  defaultLeave?: string       // 休假 default for all employees
  paychecks: Paycheck[]
}
