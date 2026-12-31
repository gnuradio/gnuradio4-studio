// SPDX-License-Identifier: MIT
import { decodeSpectrum, spectrumAxis } from '@gnuradio/studio-sdk/data'

// Display-only local maxima in the latest spectrum, never target tracks.
export function mount(root, context) {
  const doc = root.ownerDocument
  const table = doc.createElement('table')
  table.style.cssText = 'width:100%;font-size:13px;font-variant-numeric:tabular-nums;text-align:right'
  const head = table.createTHead().insertRow()
  for (const label of ['Bin', 'Frequency · Hz', 'Level · dB']) {
    const header = doc.createElement('th')
    header.textContent = label
    header.style.padding = '5px 9px'
    head.append(header)
  }
  const body = table.createTBody()
  const status = doc.createElement('p')
  status.style.cssText = 'padding:6px 9px;font-size:12px;opacity:.8'
  root.append(table, status)
  function clear() {
    body.replaceChildren()
    status.textContent = 'Inactive · no spectrum'
  }
  clear()
  const release = context.bindings.spectrum.subscribe(frame => {
    if (frame.signal.aborted) return
    if (frame.kind !== 'binary') throw Error('Expected a binary spectrum')
    const spectrum = decodeSpectrum(frame.bytes)
    frame.reportSequence(spectrum.seq)
    const { y } = spectrum
    const x = spectrumAxis(spectrum)
    const bins = []
    for (let i = 1; i + 1 < y.length; i++) {
      if (y[i] > y[i - 1] && y[i] > y[i + 1]) {
        bins.push(i)
        bins.sort((a, b) => y[b] - y[a])
        if (bins.length > 6) bins.pop()
      }
    }
    while (body.rows.length > bins.length) body.deleteRow(-1)
    bins.forEach((bin, i) => {
      const row = body.rows[i] ?? body.insertRow()
      for (const [column, value] of [bin, x[bin].toFixed(1), y[bin].toFixed(1)].entries()) {
        const cell = row.cells[column] ?? row.insertCell()
        cell.style.padding = '3px 9px'
        cell.textContent = value
      }
    })
    status.textContent = bins.length ? 'Strongest local maxima · latest frame' : 'No local maxima'
    table.dataset.sequence = spectrum.seq
  })
  return {
    update(state) { if (state.connection !== 'open') clear() },
    destroy() { release(); table.remove(); status.remove() },
  }
}
