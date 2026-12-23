// waitForFunction polls the return value synchronously. For async IPC checks
// wait for each individual result before deciding whether to poll again.
module.exports = async function waitForResult(page, predicate, arg, { timeout = 8000 } = {}) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(Error('Timed out waiting for ' + String(predicate).slice(0, 160))),
      timeout,
    )
  })
  try {
    while (!(await Promise.race([page.evaluate(predicate, arg), limit])))
      await Promise.race([page.waitForTimeout(30), limit])
  } finally {
    clearTimeout(timer)
  }
}
