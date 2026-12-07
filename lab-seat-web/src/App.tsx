import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { LabProvider } from './store/LabContext'
import { BookingDetailPage } from './pages/BookingDetailPage'
import { BookingsPage } from './pages/BookingsPage'
import { BookPage } from './pages/BookPage'
import { CheckInPage } from './pages/CheckInPage'
import { LabPage } from './pages/LabPage'
import { LoginPage } from './pages/LoginPage'

export default function App() {
  return (
    <LabProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Layout />}>
            <Route path="/lab" element={<LabPage />} />
            <Route path="/lab/book" element={<BookPage />} />
            <Route path="/lab/check-in" element={<CheckInPage />} />
            <Route path="/bookings" element={<BookingsPage />} />
            <Route path="/bookings/:id" element={<BookingDetailPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/lab" replace />} />
        </Routes>
      </BrowserRouter>
    </LabProvider>
  )
}
