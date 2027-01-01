/** Someone with IPv6 has millions of addresses that start the same. */
const networkOf = (visitor: string) => visitor.split(':').slice(0, 4).join(':')

/**
 * What each visitor can do in a day, so that one alone does not use up what is
 * for everyone. It is only in memory: nobody keeps who came.
 * @returns whether this visitor still can, and then it counts
 */
export function daily(most: number) {
  const used = new Map<string, number>()
  setInterval(() => used.clear(), 86_400_000).unref()
  return (visitor: string, times = 1) => {
    const network = networkOf(visitor)
    const count = (used.get(network) ?? 0) + times
    if (count > most) return false
    used.set(network, count)
    return true
  }
}
