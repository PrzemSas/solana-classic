import { useEffect, useRef, useState, type ReactNode } from 'react'

const paths = {
  wallet:
    'M19 7V4a1 1 0 0 0-1-1L5 5a3 3 0 0 0-2 3v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H5a2 2 0 0 1-2-1M21 12h-5a2 2 0 0 0 0 4h5m-5-2h.25',
  right: 'm9 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  menu: 'M2 7h20M2 17h20',
  close: 'M5 5l14 14M5 19 19 5',
  search: 'M17 10.5a6.75 6.75 0 1 1-13.5 0 6.75 6.75 0 1 1 13.5 0ZM15 15.5l6 6',
  pen: 'M3 21 6 8l8-4 6 6-4 8-13 3ZM3 21l7-7M13 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM14 4l2-2 6 6-2 2',
  stack: 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
}
export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function Copy({ value, label = 'Copy address', description }: { value: string; label?: string; description?: string }) {
  const [msg, set] = useState('')
  useEffect(() => {
    if (msg) {
      const t = setTimeout(() => set(''), 2200)
      return () => clearTimeout(t)
    }
  }, [msg])
  return (
    <button
      className="text"
      aria-label={description ? msg || 'Copy ' + description : undefined}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set('Copied!')
        } catch {
          set('Select the address to copy')
        }
      }}
    >
      {msg || label}
    </button>
  )
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal">
        <div className="modal-title">
          <h2>{title}</h2>
          <button aria-label="Close" className="square" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
