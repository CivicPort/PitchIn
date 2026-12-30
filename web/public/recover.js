// During an update a page can get scripts from two versions that do not fit together, and then nothing starts.
// Load it again shortly instead of leaving it blank. After 10 tries it stops, because then something else is wrong.
const started = () => document.getElementById('root')?.childElementCount > 0
addEventListener(
  'error',
  () => {
    const tries = Number(sessionStorage.getItem('reloads'))
    if (started() || tries >= 10) return
    setTimeout(() => {
      if (started()) return
      sessionStorage.setItem('reloads', String(tries + 1))
      location.reload()
    }, 1500)
  },
  true, // scripts that fail to load only tell the window this way
)
setTimeout(() => started() && sessionStorage.removeItem('reloads'), 5000)
