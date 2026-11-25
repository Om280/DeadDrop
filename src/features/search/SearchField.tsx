import { useNow } from '../../lib/useNow'
import { CornerDownLeft, History, Search, Sparkles, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Kbd } from '../../components/ui'
import { formatRelative } from '../../lib/format'
import { useHistory } from './history'
import { buildSuggestions, type Suggestion } from './suggestions'
import './SearchField.css'

export const FOCUS_SEARCH_EVENT = 'deaddrop:focus-search'

export function SearchField({
  value,
  onChange,
  onSubmit,
  size,
  autoFocus,
  onArrowDownOut,
}: {
  value: string
  onChange: (v: string) => void
  onSubmit: (q: string) => void
  size: 'hero' | 'docked'
  autoFocus?: boolean
  /** Called on ArrowDown when the dropdown is closed, so results can take focus. */
  onArrowDownOut?: () => void
}) {
  const history = useHistory()
  const inputRef = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(-1)
  const listId = useId()

  const suggestions = useMemo(() => buildSuggestions(value, history), [value, history])
  const open = focused && !dismissed && suggestions.length > 0

  useEffect(() => {
    const focus = () => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    addEventListener(FOCUS_SEARCH_EVENT, focus)
    return () => removeEventListener(FOCUS_SEARCH_EVENT, focus)
  }, [])

  const choose = (s: Suggestion) => {
    onChange(s.query)
    setDismissed(true)
    onSubmit(s.query)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) {
        if (dismissed && onArrowDownOut) onArrowDownOut()
        else setDismissed(false)
        return
      }
      setActive((i) => (i + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp' && open) {
      e.preventDefault()
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const s = open && active >= 0 ? suggestions[active] : undefined
      if (s) choose(s)
      else if (value.trim()) {
        setDismissed(true)
        onSubmit(value)
      }
    } else if (e.key === 'Escape') {
      if (open) setDismissed(true)
      else if (value) onChange('')
      else inputRef.current?.blur()
    } else if (e.key === 'Tab') {
      setDismissed(true)
    } else if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) {
      setDismissed(false) // typing reopens; bare modifiers and shortcuts do not
    }
  }

  const now = useNow()
  const firstPrompt = suggestions.findIndex((s) => s.kind === 'prompt')

  return (
    <div className={`sf sf-${size} ${open ? 'is-open' : ''}`}>
      <div className="sf-box">
        <Search className="sf-icon" size={size === 'hero' ? 18 : 16} strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={inputRef}
          className="sf-input"
          value={value}
          onChange={(e) => {
            setActive(-1)
            onChange(e.target.value)
          }}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setFocused(true)
            setDismissed(false)
          }}
          onBlur={() => setFocused(false)}
          autoFocus={autoFocus}
          placeholder="Describe a file you remember…"
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-label="Search your files"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        />
        {value ? (
          <button className="sf-clear" onMouseDown={(e) => e.preventDefault()} onClick={() => onChange('')} aria-label="Clear search">
            <X size={14} strokeWidth={2} />
          </button>
        ) : (
          <Kbd>{focused ? 'Enter' : 'Ctrl K'}</Kbd>
        )}
      </div>

      {open && (
        <ul className="sf-menu" id={listId} role="listbox" aria-label="Suggestions">
          {suggestions.map((s, i) => (
            <li key={s.kind + s.query} className="sf-group-wrap" role="presentation">
              {i === 0 && s.kind === 'history' && <div className="label sf-group">Recent</div>}
              {i === firstPrompt && <div className="label sf-group">Try describing</div>}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`sf-option ${i === active ? 'is-active' : ''} sf-${s.kind}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(s)}
              >
                {s.kind === 'history' && <History size={15} strokeWidth={1.75} aria-hidden="true" />}
                {s.kind === 'prompt' && <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />}
                {s.kind === 'submit' && <Search size={15} strokeWidth={1.75} aria-hidden="true" />}
                <span className="sf-option-text">
                  {s.kind === 'submit' ? (
                    <>
                      Search for <span className="sf-quote">“{s.query}”</span>
                    </>
                  ) : (
                    s.query
                  )}
                </span>
                {s.kind === 'history' && <span className="mono sf-when">{formatRelative(s.at, now)}</span>}
                {i === active && <CornerDownLeft className="sf-enter" size={14} strokeWidth={1.75} aria-hidden="true" />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
