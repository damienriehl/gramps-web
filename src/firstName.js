// The name to greet someone by, from their full name: "Ada" for "Ada Marie
// Finch", "Finch, Ada Marie" and "Dr. Ada Finch". Without anything but a title,
// the full name stays.

const TITLE = /^(?:dr|mr|mrs|ms|miss|prof|rev|fr|sr)\.?$/i

export function firstName(fullName = '') {
  const name = fullName.trim()
  const [last, given] = name.split(/\s*,\s*/)
  // "Ada Finch, Jr." has no given name after the comma
  const parts = (given && !/\s/.test(last) ? given : last).split(/\s+/)
  return parts.find(part => part && !TITLE.test(part)) ?? name
}
