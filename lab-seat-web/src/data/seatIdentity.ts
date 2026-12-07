export function seatCheckInPath(code?: string) {
  return code ? '/lab/check-in?' + new URLSearchParams({ code }) : '/lab/check-in'
}
