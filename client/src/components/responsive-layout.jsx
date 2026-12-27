import './responsive-layout.css'

function navigateToSection(event) {
  const id = event.currentTarget.getAttribute('href')?.slice(1)
  const target = id && document.getElementById(id)
  if (!target) return
  event.preventDefault()
  target.scrollIntoView()
  if (event.currentTarget.classList.contains('skip-link')) target.focus()
}

export function AppShell({ children }) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content" onClick={navigateToSection}>Skip to main content</a>
      {children}
    </div>
  )
}

export function AppHeader({ title, status, statusLabel, children }) {
  return (
    <header className="app-header">
      <div className="app-header__brand">
        <a className="app-brand" href="#/" aria-label={`${title} home`}>
          KrikBuzz Live
        </a>
        {status && (
          <span className={`status ${status}`} role="status" aria-label={statusLabel}>
            {statusLabel}
          </span>
        )}
      </div>
      {children}
    </header>
  )
}

export function AppNavigation({ items = [] }) {
  if (items.length === 0) return null

  return (
    <nav className="app-navigation" aria-label="Match sections">
      {items.map((item) => (
        <a key={item.href} href={item.href} onClick={navigateToSection}>
          {item.label}
        </a>
      ))}
    </nav>
  )
}

export function PageContainer({ children, className = '', ...props }) {
  return (
    <main className={`page-container ${className}`.trim()} {...props}>
      {children}
    </main>
  )
}

export function Card({ children, className = '', ...props }) {
  return (
    <section className={`card ${className}`.trim()} {...props}>
      {children}
    </section>
  )
}

export function ResponsiveGrid({ children, className = '' }) {
  return <div className={`responsive-grid ${className}`.trim()}>{children}</div>
}

export function ActionGroup({ children, className = '' }) {
  return <div className={`action-group ${className}`.trim()}>{children}</div>
}
