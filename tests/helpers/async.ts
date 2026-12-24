function errorName(error: unknown) {
  return error instanceof Error ? error.name : String(error)
}

export function observeResult(promise: Promise<void>): Promise<string> {
  return promise.then(() => 'completed', errorName)
}

export function resolveAfter<Value>(
  value: Value,
  delay: number,
): Promise<Value> {
  return new Promise(resolve => {
    setTimeout(() => resolve(value), delay)
  })
}
