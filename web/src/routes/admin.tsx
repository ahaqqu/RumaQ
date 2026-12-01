import { Outlet, createFileRoute } from '@tanstack/react-router'

function AdminLayoutStub() {
  return <Outlet />
}

export const Route = createFileRoute('/admin')({
  component: AdminLayoutStub,
})
