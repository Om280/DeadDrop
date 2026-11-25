/** Toast queue, kept apart from the component so fast refresh works and non-UI code can raise toasts. */
export interface Toast {
  id: number
  tone: 'ok' | 'warn' | 'error'
  title: string
  body?: string
}

let next = 1
export let toasts: Toast[] = []
export const listeners = new Set<(t: Toast[]) => void>()
const emit = () => listeners.forEach((l) => l(toasts))

export function toast(t: Omit<Toast, 'id'>) {
  const id = next++
  toasts = [...toasts, { ...t, id }].slice(-3)
  emit()
  // Errors stay until dismissed; they usually need reading.
  if (t.tone !== 'error') setTimeout(() => dismiss(id), 4200)
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

