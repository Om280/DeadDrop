// Scroll effects. Everything here only sets classes or one CSS variable per frame; reduced motion and phones skip the pinned parts.
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const wide = matchMedia('(min-width: 901px)')
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const $ = (s, r = document) => r.querySelector(s)
const $$ = (s, r = document) => [...r.querySelectorAll(s)]

// The hero headline's words enter one after another.
$$('.hero h1 .w').forEach((w, i) => w.style.setProperty('--i', i))

// The statement is split into words so it can be read as the page scrolls.
const big = $('[data-words]')
if (big) {
  big.innerHTML = big.textContent.trim().split(/\s+/).map((w) => `<span class="wd">${w}</span>`).join(' ')
}
const words = $$('.wd')

const bar = $('.progress i')
const nav = $('.nav')
const heroWin = $('[data-hero-window]')
const statement = $('[data-statement]')
const story = $('[data-story]')
const chapters = $$('.chapter')
const shots = $$('.stack img')
let active = -1

// How far through a tall, pinned section the viewport is: 0 at its top, 1 when its pin lets go.
const along = (el) => {
  const r = el.getBoundingClientRect()
  return clamp(-r.top / (r.height - innerHeight))
}

let queued = false
function frame() {
  queued = false
  const max = document.documentElement.scrollHeight - innerHeight
  bar?.style.setProperty('--p', max > 0 ? scrollY / max : 0)
  nav.classList.toggle('is-scrolled', scrollY > 24)
  if (reduce) return

  // The window under the headline rises as the page goes up.
  if (heroWin && scrollY < innerHeight * 1.2) {
    const p = clamp(scrollY / innerHeight)
    heroWin.style.transform = `translate3d(0, ${(-p * 9).toFixed(2)}vh, 0) scale(${(1 + p * 0.035).toFixed(4)})`
  }
  if (!wide.matches) return

  if (statement) {
    const p = clamp(along(statement) * 1.25) // finished a little before the pin lets go
    const n = Math.round(p * words.length)
    words.forEach((w, i) => w.classList.toggle('on', i < n))
  }
  if (story) {
    const i = Math.min(chapters.length - 1, Math.floor(along(story) * chapters.length * 0.999))
    if (i !== active) {
      active = i
      chapters.forEach((c, k) => c.classList.toggle('is-on', k === i))
      shots.forEach((s, k) => s.classList.toggle('is-on', k === i))
    }
  }
}
const ask = () => {
  if (!queued) {
    queued = true
    requestAnimationFrame(frame)
  }
}
addEventListener('scroll', ask, { passive: true })
addEventListener('resize', ask)
frame()

// Numbers count up once, when they come into view.
const fmt = (n) => Math.round(n).toLocaleString('en-US')
const counters = $$('[data-count]')
if (!reduce && 'IntersectionObserver' in window) {
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      seen.unobserve(e.target)
      const to = Number(e.target.dataset.count)
      const suffix = e.target.dataset.suffix ?? ''
      const t0 = performance.now()
      const tick = (t) => {
        const k = clamp((t - t0) / 1400)
        e.target.textContent = fmt(to * (1 - Math.pow(1 - k, 3))) + suffix
        if (k < 1) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }
  }, { threshold: 0.6 })
  counters.forEach((c) => {
    c.textContent = '0' + (c.dataset.suffix ?? '')
    seen.observe(c)
  })
}
