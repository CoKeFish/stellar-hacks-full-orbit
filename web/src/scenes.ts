import { get } from './dom'
import { t } from './i18n'

// The example on the home. The style moves each scene, and the bar of its step
// says when it ends. Without animations it is a list of still pictures.
const root = get('#example')
const steps = [...root.querySelectorAll<HTMLElement>('#scenes li')]
const scenes = [...root.querySelectorAll<HTMLElement>('[data-scene]')]
const pause = get<HTMLButtonElement>('#pause')
let now = 0

function show(next: number) {
  now = next
  // A step picked while paused should show its result, not an empty first frame.
  root.toggleAttribute('data-still', root.hasAttribute('data-paused'))
  for (const [i, scene] of scenes.entries()) scene.inert = i !== next
  for (const [i, step] of steps.entries()) {
    step.dataset.state = i < next ? 'done' : i === next ? 'current' : 'next'
    if (i === next) step.setAttribute('aria-current', 'step')
    else step.removeAttribute('aria-current')
  }
}
for (const [i, step] of steps.entries()) step.querySelector('button')!.addEventListener('click', () => show(i))
root.addEventListener('animationend', event => {
  if (event.animationName === 'elapse' && event.target === steps[now]) show((now + 1) % scenes.length)
})
// The same example with two people: the payer also approves.
get('#case').addEventListener('change', () => {
  const who = get<HTMLInputElement>('#case :checked').value
  for (const part of root.querySelectorAll<HTMLElement>('[data-for]')) part.hidden = part.dataset.for !== who
  get<HTMLAnchorElement>('#try').href = who === 'me' ? '#/demo/me' : '#/demo'
  // From the beginning, also if it was there.
  for (const scene of scenes) scene.inert = true
  for (const step of steps) step.dataset.state = 'next'
  void root.offsetWidth
  show(0)
})
pause.addEventListener('click', () => {
  const paused = root.toggleAttribute('data-paused')
  if (!paused) root.removeAttribute('data-still')
  pause.textContent = paused ? t('Play') : t('Pause')
})
// Keep the user's place when the postcard or the tab leaves view.
let inView = false
function updateVisibility() {
  root.toggleAttribute('data-away', !inView || document.hidden)
}
new IntersectionObserver(
  ([entry]) => {
    inView = entry.intersectionRatio >= 0.35
    updateVisibility()
  },
  { threshold: 0.35 },
).observe(root)
document.addEventListener('visibilitychange', updateVisibility)
updateVisibility()
show(0)

/** The language may have changed since the button was pressed. */
export function renameButtons() {
  pause.textContent = root.hasAttribute('data-paused') ? t('Play') : t('Pause')
}
