import { createFileRoute } from '@tanstack/react-router'
import { SignInEntryCard } from '../features/auth'
import { ProfilePage } from '../features/profile/ProfilePage'

function ProfileRouteComponent() {
  return <ProfilePage signInSlot={<SignInEntryCard />} />
}

export const Route = createFileRoute('/profile')({
  component: ProfileRouteComponent,
})
