import { createFileRoute } from '@tanstack/react-router'
import { PasarInfoPage } from '../features/pasar/PasarInfoPage'

export const Route = createFileRoute('/pasar/info')({
  component: PasarInfoPage,
})
