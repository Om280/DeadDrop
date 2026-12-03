// Test double for the OCR child: crashes, hangs, reports progress or echoes, depending on the path.
let n = 0
process.on('message', (m: { id: number; kind: string; task: { path: string } }) => {
  n++
  console.log('noise on stdout')
  if (m.task.path.includes('crash')) process.exit(3)
  if (m.task.path.includes('spin')) while (true); // like native code: never returns to the event loop
  if (m.task.path.includes('hang')) return
  if (m.task.path.includes('skip')) return void process.send!({ id: m.id, ok: false, skip: true, message: 'no good' })
  const done = () => process.send!({ id: m.id, ok: true, result: { pages: [], pageCount: n, echo: m.task.path, pid: process.pid, execArgv: process.execArgv } })
  if (!m.task.path.includes('slow')) return void done()
  let ticks = 0
  const t = setInterval(() => {
    if (++ticks < 15) return void process.send!({ id: m.id, progress: true })
    clearInterval(t)
    done()
  }, 200)
})
process.on('disconnect', () => process.exit(0))
