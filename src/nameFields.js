import {html, nothing} from 'lit'

// A relative writes a first and a last name. The server keeps one line.
export const joinNames = (...names) =>
  names
    .map(name => name.trim())
    .filter(Boolean)
    .join(' ')

// A stored name came in one line, so its last word is only a first guess.
export const splitNames = name => {
  const words = (name ?? '').trim().split(/\s+/)
  const last = words.length > 1 ? words.pop() : ''
  return [words.join(' '), last]
}

// The first field keeps the ID that errors and focus use.
export const renderOwnName = (
  _,
  {
    id,
    names: [first, last] = ['', ''],
    disabled,
    invalid,
    hint,
    required = true,
  }
) => {
  const input = (name, label, value, autocomplete) => html`<div class="field">
    <label for=${name}>${_(label)}</label>
    <input
      id=${name}
      name=${name}
      autocomplete=${autocomplete}
      ?required=${required}
      maxlength="200"
      .value=${value}
      ?disabled=${disabled}
      aria-invalid=${Boolean(invalid)}
      aria-describedby=${hint ?? nothing}
    />
  </div>`
  return html`<div class="names">
    ${input(id, 'Your first name', first, 'given-name')}
    ${input('last_name', 'Your last name', last, 'family-name')}
  </div>`
}
