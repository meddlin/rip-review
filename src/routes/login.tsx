import { useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { LogIn } from 'lucide-react'
import { ErrorText, Field, Spinner } from '~/components/app'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { signIn } from '~/server/fns'

export const Route = createFileRoute('/login')({ component: Login })

function Login() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm animate-in fade-in slide-in-from-bottom-3 duration-500">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <img src="/icon.svg" alt="" className="size-16 rounded-2xl shadow-lg ring-1 ring-black/5" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">rip-review</h1>
            <p className="text-sm text-muted-foreground">Check every rip before it lands on the NAS.</p>
          </div>
        </div>
        <form
          className="flex flex-col gap-4 rounded-xl border bg-card p-6 shadow-sm"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            try {
              const r = await signIn({ data: { password } })
              if (!r.ok) return setError('Wrong password.')
              await router.invalidate()
              await router.navigate({ to: '/' })
            } finally {
              setBusy(false)
            }
          }}
        >
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              aria-invalid={!!error || undefined}
              onChange={(e) => {
                setPassword(e.target.value)
                setError('')
              }}
              className="h-10"
            />
          </Field>
          {error && <ErrorText>{error}</ErrorText>}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? <Spinner /> : <LogIn />}
            Sign in
          </Button>
        </form>
      </div>
    </main>
  )
}
