import {sharedUploader} from '../../src/recordings/uploader.js'

const turn = () =>
  new Promise(resolve => {
    setTimeout(resolve)
  })

// Ends what a test began, before the next one starts or the page of the tests
// is gone: record pages store their last seconds, and the uploader of the
// account stops as if its owner had signed out. Otherwise it goes on trying,
// and the page of an earlier test draws itself again in a later one.
export async function restRecordings(auth) {
  const recorders = [
    ...document.querySelectorAll('grampsjs-view-record'),
  ].flatMap(({_recorder: recorder}) => recorder ?? [])
  document.body.replaceChildren()
  await Promise.all(
    recorders.map(async recorder => {
      await recorder._turn
      await recorder._writes
    })
  )
  const uploader = sharedUploader(auth)
  uploader._auth = {}
  uploader.wake()
  while (uploader._running) await uploader._running // eslint-disable-line no-await-in-loop
  await turn()
}
