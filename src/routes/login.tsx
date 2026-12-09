import { useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { signIn } from '~/server/fns'

export const Route = createFileRoute('/login')({ component: Login })

function Login() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  return (
    <main style={{ maxWidth: 360, marginTop: '15vh' }}>
      <form
        className="panel stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const r = await signIn({ data: { password } })
          if (!r.ok) return setError('Wrong password.')
          await router.invalidate()
          await router.navigate({ to: '/' })
        }}
      >
        <h1>rip-review</h1>
        <label>
          Password
          <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="primary" type="submit">
          Sign in
        </button>
      </form>
    </main>
  )
}
