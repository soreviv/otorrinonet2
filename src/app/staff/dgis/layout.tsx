import { requireMedico } from '@/lib/dal'

export default async function DgisLayout({ children }: { children: React.ReactNode }) {
  await requireMedico()
  return children
}
