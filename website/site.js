// Scroll effects. Everything here only sets classes or one CSS variable per frame; reduced motion and phones skip the pinned parts.
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const wide = matchMedia('(min-width: 701px)')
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
const hero = $('[data-hero]')
const heroCopy = $('.hero-copy')
const glowA = $('.glow.a')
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

  // Scroll scene: the headline lifts and fades, the window starts tipped back, rises and flattens to fill the screen.
  if (hero && wide.matches) {
    const p = clamp(along(hero))
    const e = 1 - Math.pow(1 - p, 3)
    heroCopy.style.opacity = (1 - clamp(p * 2.2)).toFixed(3)
    heroCopy.style.transform = `translate3d(0, ${(-p * 90).toFixed(1)}px, 0)`
    heroWin.style.transform = `translate3d(0, ${(-e * 46).toFixed(2)}vh, 0) rotateX(${((1 - e) * 16).toFixed(2)}deg) scale(${(0.94 + e * 0.1).toFixed(4)})`
    glowA.style.opacity = (0.5 + p * 0.5).toFixed(2)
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

// Mouse light, hero tilt, magnetic buttons, scroll reveals, parallax glow.
$$('.privacy-grid > *, .facts li, .numbers-grid > div, .library-grid > *, .download-grid > *, .specs > div, .faq-grid > *, .qa details').forEach((el, i) => { el.classList.add('rv'); el.style.setProperty('--d', i % 4) })
if (!reduce && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: 0.12 })
  $$('.rv').forEach((el) => io.observe(el))
} else $$('.rv').forEach((el) => el.classList.add('in'))
if (!reduce) {
  const spot = $('.spot')
  const win = $('.hero-window .window')
  addEventListener('pointermove', (e) => {
    spot?.style.setProperty('--mx', e.clientX + 'px'); spot?.style.setProperty('--my', e.clientY + 'px')
    if (win) {
      const r = win.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
      if (x > -0.2 && x < 1.2 && y > -0.6 && y < 1.4) {
        win.style.setProperty('--ry', ((x - 0.5) * 7).toFixed(2) + 'deg'); win.style.setProperty('--rx', ((0.5 - y) * 4).toFixed(2) + 'deg')
        win.style.setProperty('--gx', x * 100 + '%'); win.style.setProperty('--gy', y * 100 + '%')
      } else { win.style.setProperty('--rx', '0deg'); win.style.setProperty('--ry', '0deg') }
    }
  }, { passive: true })
  $$('.btn').forEach((b) => {
    b.addEventListener('pointermove', (e) => { const r = b.getBoundingClientRect(); b.style.transform = `translate(${((e.clientX - r.left) / r.width - 0.5) * 10}px, ${((e.clientY - r.top) / r.height - 0.5) * 8}px)` })
    b.addEventListener('pointerleave', () => { b.style.transform = '' })
  })
  addEventListener('scroll', () => document.documentElement.style.setProperty('--sy', scrollY), { passive: true })
}

// Cursor: a ring that follows with lag, grows over links, reads "Open" over screenshots, and leaves a short ember trail.
if (!reduce && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  const cur = $('.cur'), ring = $('.ring', cur), dot = $('.dot', cur), lab = $('.lab', cur), cv = $('.trail'), g = cv.getContext('2d')
  let mx = -100, my = -100, rx = -100, ry = -100, dpr = 1
  const bits = []
  const size = () => { dpr = devicePixelRatio || 1; cv.width = innerWidth * dpr; cv.height = innerHeight * dpr }
  size(); addEventListener('resize', size)
  addEventListener('pointermove', (e) => {
    mx = e.clientX; my = e.clientY; cur.classList.add('on')
    const t = e.target.closest?.('a, button, summary, .btn')
    const v = !t && e.target.closest?.('.window')
    cur.classList.toggle('link', !!t); cur.classList.toggle('view', !!v)
    lab.textContent = v ? 'Look' : ''
    if (Math.random() < 0.7) bits.push({ x: mx, y: my, vx: (Math.random() - 0.5) * 0.8, vy: (Math.random() - 0.5) * 0.8 - 0.2, life: 1, s: 3 + Math.random() * 4 })
  }, { passive: true })
  document.addEventListener('pointerleave', () => cur.classList.remove('on'))
  addEventListener('pointerdown', () => cur.classList.add('down'))
  addEventListener('pointerup', () => cur.classList.remove('down'))
  const loop = () => {
    rx += (mx - rx) * 0.18; ry += (my - ry) * 0.18
    ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`; lab.style.transform = `translate3d(calc(${rx}px - 50%), calc(${ry}px - 50%), 0)`
    dot.style.transform = `translate3d(${mx}px, ${my}px, 0)`
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight)
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i]; b.life -= 0.035; b.x += b.vx; b.y += b.vy
      if (b.life <= 0) { bits.splice(i, 1); continue }
      g.fillStyle = `rgba(217,119,87,${(b.life * 0.8).toFixed(3)})`
      g.fillRect(b.x - b.s * b.life / 2, b.y - b.s * b.life / 2, b.s * b.life, b.s * b.life)
    }
    requestAnimationFrame(loop)
  }
  loop()
}
