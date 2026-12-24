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
  for (const [i, scene] of scenes.entries()) scene.hidden = i !== next
  for (const [i, step] of steps.entries()) {
    step.dataset.state = i < next ? 'done' : i === next ? 'current' : 'next'
    if (i === next) step.setAttribute('aria-current', 'step')
    else step.removeAttribute('aria-current')
  }
}
for (const [i, step] of steps.entries()) step.querySelector('button')!.addEventListener('click', () => show(i))
root.addEventListener('animationend', event => {
  if (event.animationName === 'elapse') show((now + 1) % scenes.length)
})
pause.addEventListener('click', () => {
  const paused = root.toggleAttribute('data-paused')
  pause.textContent = paused ? t('Play') : t('Pause')
})
// It waits for whoever has not reached it yet.
new IntersectionObserver(([{ isIntersecting }]) => root.toggleAttribute('data-away', !isIntersecting), { threshold: .35 }).observe(root)
show(0)

/** The language may have changed since the button was pressed. */
export function renameButtons() {
  pause.textContent = root.hasAttribute('data-paused') ? t('Play') : t('Pause')
}
