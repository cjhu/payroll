import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Login from './pages/Login'
import Employees from './pages/Employees'
import PayrollCycles from './pages/PayrollCycles'
import CycleDetail from './pages/CycleDetail'
import PaycheckEditor from './pages/PaycheckEditor'
import FieldLibrary from './pages/FieldLibrary'
import Sidebar from './components/Sidebar'
import ProtectedRoute from './components/ProtectedRoute'
import { isConfigured } from './supabase'

function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-gray-100">
      <Sidebar />
      <main className="flex-1 overflow-auto">
        {children}
      </main>
    </div>
  )
}

function SetupScreen() {
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="bg-white border border-gray-200 rounded-[8px] p-[40px] max-w-[480px] w-full">
        <h1 className="text-[18px] font-semibold text-gray-900 mb-[8px]">需要設定 Supabase</h1>
        <p className="text-[14px] text-gray-600 mb-[24px] leading-relaxed">
          請先建立 Supabase 專案並填入 API 金鑰，才能使用此系統。
        </p>
        <ol className="text-[14px] text-gray-700 flex flex-col gap-[12px] list-decimal list-inside">
          <li>前往 <strong>supabase.com</strong> 建立免費帳號與新專案</li>
          <li>進入專案 → <strong>Settings → API</strong>，複製 Project URL 和 anon key</li>
          <li>
            開啟專案根目錄的 <code className="bg-gray-100 px-[4px] py-[1px] rounded text-[13px]">.env.local</code> 並填入：
            <pre className="bg-gray-100 rounded-[6px] p-[12px] mt-[8px] text-[12px] leading-relaxed overflow-auto">
{`VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJh...`}
            </pre>
          </li>
          <li>進入 Supabase SQL Editor，貼上並執行 <code className="bg-gray-100 px-[4px] py-[1px] rounded text-[13px]">supabase/migrations/001_init.sql</code></li>
          <li>重新啟動 dev server（重跑 <code className="bg-gray-100 px-[4px] py-[1px] rounded text-[13px]">npm run dev</code>）</li>
        </ol>
      </div>
    </div>
  )
}

export default function App() {
  if (!isConfigured) return <SetupScreen />

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/employees"
          element={
            <ProtectedRoute>
              <AppShell><Employees /></AppShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/payroll"
          element={
            <ProtectedRoute>
              <AppShell><PayrollCycles /></AppShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/payroll/:cycleId"
          element={
            <ProtectedRoute>
              <AppShell><CycleDetail /></AppShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/payroll/:cycleId/:employeeId"
          element={
            <ProtectedRoute>
              <AppShell><PaycheckEditor /></AppShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/fields"
          element={
            <ProtectedRoute>
              <AppShell><FieldLibrary /></AppShell>
            </ProtectedRoute>
          }
        />
        <Route path="/" element={<Navigate to="/employees" replace />} />
        <Route path="*" element={<Navigate to="/employees" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
