// S1 · Sign in (FR-01, FR-02)
import { useState } from 'react'
import { useSession } from '../lib/store'

export default function SignIn() {
  const { auth, signIn } = useSession()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const message = auth.error ?? err
  return (
    <main className="signin">
      <div />
      <div>
        <div className="wordmark">SIKE</div>
        <div className="tagline">Sequence · Inform · Keep time · Engage</div>
        <p className="muted small" style={{ textAlign: 'center', marginTop: 8 }}>PARSEC Whitefield · facilitators</p>
      </div>
      <div>
        {message && <div className="card warn" role="alert"><strong>Sign-in refused.</strong><br />{message}</div>}
        <button className="btn p block big" disabled={busy} onClick={async () => {
          setBusy(true); setErr(null)
          try { await signIn() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
        }}>
          <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.6 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.8 6C12.3 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-2.8-.4-4H24v8.1h12.7c-.3 2.1-1.7 5.3-4.9 7.4l7.5 5.8c4.5-4.1 7.2-10.2 7.2-17.3z"/><path fill="#FBBC05" d="M10.4 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2 1.4-4.7 2.4-8.4 2.4-6.3 0-11.7-4-13.6-9.6l-7.8 6C6.5 42.6 14.6 48 24 48z"/></svg>
          Continue with Google
        </button>
        <p className="muted small" style={{ textAlign: 'center', marginTop: 12 }}>
          Foundation accounts only<br />@paramfoundation.org · @paraminnovation.org
        </p>
      </div>
    </main>
  )
}
