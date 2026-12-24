import './storageFallback.js'
import {GrampsJs} from './GrampsJs.js'
import './config.js'
import {watchDialogs} from './scrollLock.js'

watchDialogs()

customElements.define('gramps-js', GrampsJs)
