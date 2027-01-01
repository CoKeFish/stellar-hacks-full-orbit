// Things that wait for each other, in the order in which they came.

/** Each thing waits for the one before, and whoever asked gets its result. */
export function line() {
  let last: Promise<unknown> = Promise.resolve()
  return <Result>(work: () => Promise<Result>): Promise<Result> => {
    const mine = last.then(work)
    last = mine.catch(() => {})
    return mine
  }
}

/**
 * One at a time too, but nobody waits for the result: they can ask how many go first.
 * @param last the jobs that let all the others go before them
 */
export function queue<Job>(work: (job: Job) => Promise<unknown>, last: (job: Job) => boolean = () => false) {
  const waiting: Job[] = []
  let busy = false
  async function go() {
    if (busy) return
    busy = true
    // A job that fails does not stop the ones behind it.
    for (let job = waiting.shift(); job; job = waiting.shift())
      await work(job).catch(reason => console.log(`queue: ${reason instanceof Error ? reason.message : reason}`))
    busy = false
  }
  return {
    add(job: Job) {
      const place = last(job) ? -1 : waiting.findIndex(last)
      waiting.splice(place < 0 ? waiting.length : place, 0, job)
      void go()
    },
    /** How many go before this one. Undefined if it does not wait. */
    ahead(is: (job: Job) => boolean) {
      const place = waiting.findIndex(is)
      return place < 0 ? undefined : place + Number(busy)
    },
    count: () => waiting.length + Number(busy),
    /** How many would go before this one if it came now. */
    before: (job: Job) => (last(job) ? waiting : waiting.filter(other => !last(other))).length + Number(busy),
  }
}
