import code from '../../gmail/Code.js?raw'
import manifest from '../../gmail/appsscript.json?raw'
import { copyButton, get } from './dom'

// The page about the add-on for Gmail. Whoever wants to try it pastes these two
// files in a project of their own.
copyButton(get<HTMLButtonElement>('#copy-code'), () => code)
copyButton(get<HTMLButtonElement>('#copy-manifest'), () => manifest)
